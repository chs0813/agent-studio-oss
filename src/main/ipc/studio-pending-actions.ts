import { readStudioOrchestrationOwner } from '../startup/studio-orchestration-owner'
import type { StudioOperationStore } from '../studio-ops/studio-operation-source'
import { app, ipcMain, type WebContents } from 'electron'
import type { Store } from '../persistence'
import type { RoomV2Runtime } from '../room-v2/room-v2-runtime'
import type { NativeChatMessageQueue } from '../native-chat/native-chat-message-queue'
import { agentHookServer } from '../agent-hooks/server'
import { nativeApprovalInbox, nativeSessionAdapters } from './native-chat-session-adapters'
import { isTrustedBrowserRenderer, requireTrustedBrowserRenderer } from './browser-renderer-trust'
import { StudioPendingActions } from '../studio-ops/studio-pending-actions'
import { studioPendingActionSources } from '../studio-ops/studio-pending-action-sources'
import { createPendingActionNotifications } from './studio-pending-action-notifications'

export function registerStudioPendingActionHandlers(
  store: Pick<Store, 'getSettings' | 'getManagedAgentInstances' | 'onSettingsChanged'> &
    StudioOperationStore,
  rooms: RoomV2Runtime | null,
  queue: Pick<NativeChatMessageQueue, 'listQuotaRecoveryCandidates' | 'subscribeAll'>
): StudioPendingActions {
  const service = new StudioPendingActions(
    studioPendingActionSources({
      store,
      rooms,
      readRooms: () => readStudioOrchestrationOwner()?.currentRoomV2() ?? null,
      queue,
      nativeInbox: nativeApprovalInbox,
      hooks: agentHookServer,
      onNativeEvent: (listener) => nativeSessionAdapters.onEvent(listener)
    })
  )
  const clients = new Map<WebContents, string>()
  const send = (channel: string, payload: unknown): void => {
    for (const [client, url] of clients) {
      if (isTrustedBrowserRenderer(client) && client.getURL() === url) {
        client.send(channel, payload)
      } else {
        clients.delete(client)
      }
    }
  }
  const runtimeEvents = rooms?.getStatus().ready ? rooms.repository.runtimeEvents : undefined
  const previousPending = new Map<string, string>()
  const notifications = createPendingActionNotifications(
    store,
    service,
    (notice) => send('studioPendingActions:notification', notice),
    runtimeEvents
  )
  const settingsCleanup = store.onSettingsChanged(() => notifications.settingsChanged())
  const unsubscribe = service.subscribe((update) => {
    send('studioPendingActions:changed', update)
    const snapshot = service.snapshot()
    for (const item of snapshot.items) {
      runtimeEvents?.append({
        kind: 'approval',
        objectId: item.id,
        state: 'open',
        level: 'warn',
        reason: item.source
      })
    }
    const currentIds = new Set(snapshot.items.map((item) => item.id))
    for (const [id, source] of previousPending) {
      if (!currentIds.has(id) && !snapshot.unavailableSources.some((value) => value === source)) {
        runtimeEvents?.append({
          kind: 'approval',
          objectId: id,
          state: 'resolved',
          level: 'info',
          reason: source
        })
      }
    }
    previousPending.clear()
    for (const item of snapshot.items) {
      previousPending.set(item.id, item.source)
    }
    notifications.update(snapshot.items)
  })
  ipcMain.handle('studioPendingActions:getSnapshot', async (event) => {
    requireTrustedBrowserRenderer(event)
    const sender = event.sender
    if (!clients.has(sender)) {
      sender.once('destroyed', () => clients.delete(sender))
    }
    const url = sender.getURL()
    clients.set(sender, url)
    const snapshot = await service.read()
    requireTrustedBrowserRenderer(event)
    if (sender.getURL() !== url) {
      clients.delete(sender)
      throw new Error('ipc_untrusted_renderer')
    }
    return snapshot
  })
  app.once('will-quit', () => {
    unsubscribe()
    settingsCleanup()
    notifications.close()
    service.close()
    clients.clear()
    ipcMain.removeHandler('studioPendingActions:getSnapshot')
  })
  return service
}
