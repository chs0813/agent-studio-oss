import { useEffect } from 'react'

/** How long the list waits for a burst of Room events to settle before reloading. */
export const ROOM_LIST_REFRESH_DEBOUNCE_MS = 300

/**
 * Reloads the Room list when a Room other than the open one changes.
 *
 * Why: the list was read once when the Room page opened, so a Room an Agent or the API
 * created, or a message posted to another Room, did not appear until the page was
 * reopened. The open Room already reloads the list after acknowledging what it read.
 */
export function useRoomListRefresh(
  enabled: boolean,
  isSelectedRoom: (roomId: string) => boolean,
  reloadOverviews: () => Promise<unknown>
): void {
  useEffect(() => {
    const subscribeRoomList = window.api.roomV2.subscribeRoomList
    if (!enabled || typeof subscribeRoomList !== 'function') {
      return
    }
    let timer: ReturnType<typeof setTimeout> | null = null
    const unsubscribe = subscribeRoomList((roomId) => {
      if (isSelectedRoom(roomId) || timer) {
        return
      }
      timer = setTimeout(() => {
        timer = null
        void reloadOverviews().catch(() => undefined)
      }, ROOM_LIST_REFRESH_DEBOUNCE_MS)
    })
    return () => {
      if (timer) {
        clearTimeout(timer)
      }
      unsubscribe()
    }
  }, [enabled, isSelectedRoom, reloadOverviews])
}
