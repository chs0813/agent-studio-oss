import { useEffect } from 'react'
import type { RoomV2Snapshot } from '../../../../shared/room-v2-api-types'
import { cacheSnapshot } from './room-workspace-cache'

/** How often a Room with a working member re-reads its member state. */
export const ROOM_WORKING_REFRESH_MS = 3000

/**
 * Re-reads the open Room's snapshot while any member is working.
 *
 * Why: the event stream carries messages, not delivery state, so a member that finishes
 * after posting its reply stayed "working" (with a growing timer) until the Room was
 * reopened. Polling only runs while something is working and stops on the first
 * snapshot where nothing is.
 */
export function useRoomWorkingSnapshotRefresh(
  roomId: string | null,
  snapshot: RoomV2Snapshot | null,
  isCurrent: (roomId: string) => boolean,
  apply: (snapshot: RoomV2Snapshot) => void
): void {
  const working =
    snapshot?.room.id === roomId &&
    (snapshot?.memberActivity ?? []).some((activity) => activity.state === 'working')
  useEffect(() => {
    if (!roomId || !working) {
      return
    }
    let stopped = false
    const timer = setInterval(() => {
      void window.api.roomV2.getRoom({ roomId }).then(
        (next) => {
          if (stopped || !isCurrent(roomId)) {
            return
          }
          cacheSnapshot(roomId, next)
          apply(next)
        },
        () => undefined
      )
    }, ROOM_WORKING_REFRESH_MS)
    return () => {
      stopped = true
      clearInterval(timer)
    }
  }, [apply, isCurrent, roomId, working])
}
