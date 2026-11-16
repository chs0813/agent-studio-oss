import { ipcMain, webContents, type IpcMainInvokeEvent } from 'electron'

import type { RoomV2Repository } from '../room-v2/room-v2-repository'

const listeners = new Map<number, () => void>()
const cleanupRegistered = new Set<number>()

function stopFor(senderId: number): void {
  listeners.get(senderId)?.()
  listeners.delete(senderId)
}

/** Drop Room list subscriptions before the Room database is closed. */
export function clearRoomV2RoomListSubscriptions(): void {
  for (const senderId of listeners.keys()) {
    stopFor(senderId)
  }
}

/**
 * Tells each subscribed window which Room just changed, so its Room list reloads.
 *
 * Why: the list was read once when the Room page opened, and only the open Room had an
 * event stream. A Room created or written to elsewhere (an Agent's Room tool, the API)
 * stayed missing or stale until the page was reopened. Only the Room id is sent; the
 * window reads the list through the normal list call.
 */
export function registerRoomV2RoomListHandlers(
  runtime: { repository: Pick<RoomV2Repository, 'subscribeRoomEvents'> },
  requireReady: () => unknown
): void {
  ipcMain.handle('roomV2:subscribeRoomList', (event: IpcMainInvokeEvent) => {
    requireReady()
    const senderId = event.sender.id
    stopFor(senderId)
    const unsubscribe = runtime.repository.subscribeRoomEvents(null, (next) => {
      const sender = webContents.fromId(senderId)
      if (!sender || sender.isDestroyed()) {
        stopFor(senderId)
        return
      }
      sender.send('roomV2:roomListChanged', { roomId: next.roomId })
    })
    listeners.set(senderId, unsubscribe)
    if (!cleanupRegistered.has(senderId)) {
      cleanupRegistered.add(senderId)
      event.sender.once('destroyed', () => {
        cleanupRegistered.delete(senderId)
        stopFor(senderId)
      })
    }
  })
  ipcMain.handle('roomV2:unsubscribeRoomList', (event: IpcMainInvokeEvent) => {
    stopFor(event.sender.id)
  })
}
