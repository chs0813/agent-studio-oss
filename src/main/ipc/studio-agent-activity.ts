import { app, ipcMain, type WebContents } from 'electron'
import type { Store } from '../persistence'
import type { RoomV2Runtime } from '../room-v2/room-v2-runtime'
import type { NativeChatMessageQueue } from '../native-chat/native-chat-message-queue'
import type { StudioAgentActivitySnapshot } from '../../shared/studio-agent-activity'
import { agentHookServer } from '../agent-hooks/server'
import type { StudioAgentActivity } from '../../shared/studio-agent-activity'
import { readStudioAgentActivity } from '../studio-ops/studio-agent-activity'
import { readBackgroundWorkActivity } from '../studio-ops/studio-background-activity'
import type { NativeSessionBackgroundWork } from '../../shared/native-session-adapter-types'
import { listNativeSessionBackgroundWork } from '../native-session/native-session-background-registry'
import { readStudioUnmanagedRunning } from '../studio-ops/studio-unmanaged-activity'
import type { StudioUnmanagedRunning } from '../../shared/studio-agent-activity'
import { StudioActivityProjection } from '../studio-ops/studio-activity-projection'
import { claimNativeChatSessionsForAgents } from '../native-chat/native-chat-session-agent-claim'
import {
  scheduleStudioStatusFlush,
  subscribeStudioStatusFlush,
  type StudioStatusReason
} from '../studio-ops/studio-status-refresh'
import { isTrustedBrowserRenderer, requireTrustedBrowserRenderer } from './browser-renderer-trust'

let releaseActivityFlush: (() => void) | null = null

export function registerStudioAgentActivityHandlers(
  store: Pick<Store, 'getManagedAgentInstances' | 'onManagedAgentDirectoryChanged'>,
  rooms: RoomV2Runtime | null,
  queue: Pick<NativeChatMessageQueue, 'listActivity' | 'subscribeAll'> &
    Partial<Pick<NativeChatMessageQueue, 'listOpenItems'>>
): void {
  const clients = new Map<WebContents, string>()
  const projection = new StudioActivityProjection()
  let snapshot: StudioAgentActivitySnapshot = { revision: 0, items: [], unavailable: false }
  let closed = false
  let backgroundKey = ''
  const refresh = () => {
    let items = snapshot.items
    let unmanagedRunning = snapshot.unmanagedRunning ?? []
    let unavailable = false
    try {
      if (rooms && !rooms.getStatus().ready) {
        throw new Error('room_v2_not_ready')
      }
      const agents = store.getManagedAgentInstances()
      const work = listNativeSessionBackgroundWork()
      backgroundKey = backgroundWorkKey(work)
      items = readStudioAgentActivity(
        {
          rooms: rooms?.repository ?? null,
          agents,
          queue: () => queue.listActivity(claimNativeChatSessionsForAgents(agents)),
          hooks: () => agentHookServer.getStatusSnapshot()
        },
        { projection, reasons: projection.takeReasons() },
        readBackgroundWorkActivity({ work, agents, rooms: rooms?.repository ?? null })
      )
      unmanagedRunning = readStudioUnmanagedRunning({
        agents,
        queueItems: [
          ...(queue.listOpenItems?.() ?? []),
          ...work.map(({ binding }) => ({ status: 'working' as const, binding }))
        ],
        hooks: agentHookServer.getStatusSnapshot()
      })
    } catch {
      unavailable = true
    }
    if (
      unavailable === snapshot.unavailable &&
      sameActivities(items, snapshot.items) &&
      sameUnmanaged(unmanagedRunning, snapshot.unmanagedRunning ?? [])
    ) {
      return
    }
    snapshot = { revision: snapshot.revision + 1, items, unmanagedRunning, unavailable }
    for (const [client, url] of clients) {
      if (isTrustedBrowserRenderer(client) && client.getURL() === url) {
        client.send('studioAgentActivity:changed', snapshot)
      } else {
        clients.delete(client)
      }
    }
  }
  const schedule = (reason: StudioStatusReason) => {
    if (!closed) {
      scheduleStudioStatusFlush(reason)
    }
  }
  // Background work ends without a queue or room change; re-read when the set it covers moved.
  const checkBackground = () => {
    if (!closed && backgroundWorkKey(listNativeSessionBackgroundWork()) !== backgroundKey) {
      schedule('global')
    }
  }
  const backgroundTimer = setInterval(checkBackground, BACKGROUND_CHECK_MS)
  backgroundTimer.unref?.()
  const repository = rooms?.getStatus().ready ? rooms.repository : null
  releaseActivityFlush?.()
  const releaseFlush = subscribeStudioStatusFlush(() => {
    if (!closed) {
      refresh()
    }
  })
  releaseActivityFlush = releaseFlush
  const cleanup = [
    releaseFlush,
    () => clearInterval(backgroundTimer),
    queue.subscribeAll((next) => {
      projection.noteQueue(next)
      schedule('queue')
    }),
    agentHookServer.subscribeStatusRowMutations(() => {
      projection.note('hooks')
      schedule('hooks')
    }),
    store.onManagedAgentDirectoryChanged(() => {
      projection.note('global')
      schedule('global')
    }),
    repository?.subscribeRoomEvents(null, (event) => {
      projection.note({ roomId: event.roomId })
      schedule({ roomId: event.roomId })
    }),
    repository?.activityChanges.subscribe(() => {
      projection.note('global')
      schedule('global')
    })
  ]
  ipcMain.handle('studioAgentActivity:getSnapshot', (event) => {
    requireTrustedBrowserRenderer(event)
    const sender = event.sender
    if (!clients.has(sender)) {
      sender.once('destroyed', () => clients.delete(sender))
    }
    clients.set(sender, sender.getURL())
    refresh()
    return snapshot
  })
  app.once('will-quit', () => {
    closed = true
    if (releaseActivityFlush === releaseFlush) {
      releaseActivityFlush = null
    }
    cleanup.forEach((close) => close?.())
    clients.clear()
    ipcMain.removeHandler('studioAgentActivity:getSnapshot')
  })
}

/**
 * A turn's end already refreshes the snapshot through its queue row; the work it leaves running
 * ends with no queue or room change, so the set is re-read on this interval.
 */
const BACKGROUND_CHECK_MS = 10_000

function backgroundWorkKey(work: readonly NativeSessionBackgroundWork[]): string {
  return work
    .map(({ binding, since }) => `${binding.agent}\n${binding.sessionId}\n${since}`)
    .sort()
    .join('\n\n')
}

function sameWhere(
  left: StudioAgentActivity['where'],
  right: StudioAgentActivity['where']
): boolean {
  if (left.kind !== right.kind) {
    return false
  }
  if (left.kind === 'room' && right.kind === 'room') {
    return left.roomId === right.roomId && left.title === right.title
  }
  if (left.kind === 'terminal' && right.kind === 'terminal') {
    return (
      left.connectionId === right.connectionId &&
      left.tabId === right.tabId &&
      left.worktreeId === right.worktreeId &&
      left.paneKey === right.paneKey &&
      left.title === right.title
    )
  }
  if (left.kind === 'session' && right.kind === 'session') {
    return (
      left.sessionId === right.sessionId &&
      left.title === right.title &&
      left.binding.agent === right.binding.agent &&
      left.binding.sessionId === right.binding.sessionId &&
      left.binding.managedAgentId === right.binding.managedAgentId &&
      left.binding.agentInstanceId === right.binding.agentInstanceId &&
      left.binding.cwd === right.binding.cwd &&
      left.binding.model === right.binding.model &&
      left.binding.effort === right.binding.effort &&
      left.binding.sourceSessionId === right.binding.sourceSessionId &&
      left.binding.transcriptPath === right.binding.transcriptPath
    )
  }
  return false
}

function sameActivity(left: StudioAgentActivity, right: StudioAgentActivity): boolean {
  const leftMessage = left.directMessage
  const rightMessage = right.directMessage
  return (
    left.agentId === right.agentId &&
    left.state === right.state &&
    left.since === right.since &&
    left.deliveryStatus === right.deliveryStatus &&
    left.reasonCode === right.reasonCode &&
    left.model === right.model &&
    left.modelReportedAt === right.modelReportedAt &&
    left.attentionId === right.attentionId &&
    left.quotaResetAt === right.quotaResetAt &&
    left.lastActivityAt === right.lastActivityAt &&
    leftMessage?.kind === rightMessage?.kind &&
    leftMessage?.fromAgentId === rightMessage?.fromAgentId &&
    leftMessage?.fromName === rightMessage?.fromName &&
    leftMessage?.dmId === rightMessage?.dmId &&
    leftMessage?.direction === rightMessage?.direction &&
    sameWhere(left.where, right.where)
  )
}

function sameActivities(
  left: readonly StudioAgentActivity[],
  right: readonly StudioAgentActivity[]
): boolean {
  return (
    left.length === right.length &&
    left.every((item, index) => {
      const other = right[index]
      return other !== undefined && sameActivity(item, other)
    })
  )
}

function sameUnmanaged(
  left: readonly StudioUnmanagedRunning[],
  right: readonly StudioUnmanagedRunning[]
): boolean {
  return (
    left.length === right.length &&
    left.every(
      (item, index) => item.key === right[index]?.key && item.system === right[index]?.system
    )
  )
}
