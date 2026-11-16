import type { RoomV2Snapshot } from '../../../../shared/room-v2-api-types'
import type { RoomV2Event } from '../../../../shared/room-v2-types'
import { MAX_CACHED_ROOMS, RoomTimelineCache } from './room-timeline-cache'

export const timelineCache = new RoomTimelineCache()
export const snapshotCache = new Map<string, RoomV2Snapshot>()
const SELECTED_ROOM_KEY = 'agent-studio.room-selected-id'

export function cacheSnapshot(roomId: string, value: RoomV2Snapshot): void {
  snapshotCache.delete(roomId)
  snapshotCache.set(roomId, value)
  while (snapshotCache.size > MAX_CACHED_ROOMS) {
    snapshotCache.delete(snapshotCache.keys().next().value!)
  }
}

export async function fetchTimeline(roomId: string): Promise<readonly RoomV2Event[]> {
  const read = timelineCache.beginRead(roomId)
  const request = timelineCache.nextRequest(roomId)
  const page = await window.api.roomV2.listEvents(request)
  if (request.afterSequence !== undefined && page.events.length === request.limit) {
    // A long backlog must not require unbounded IPC or leave a cursor gap.
    // Show the bounded latest window; earlier events stay accessible via paging.
    const latest = await window.api.roomV2.listEvents({
      roomId,
      beforeSequence: Number.MAX_SAFE_INTEGER,
      limit: 100
    })
    return timelineCache.mergeRead(roomId, read, latest.events, 'replace')
  }
  return timelineCache.mergeRead(
    roomId,
    read,
    page.events,
    request.beforeSequence === undefined ? 'append' : 'replace'
  )
}

export function readSelectedRoom(): string | null {
  try {
    return localStorage.getItem(SELECTED_ROOM_KEY)
  } catch {
    return null
  }
}

export function rememberSelectedRoom(roomId: string): void {
  try {
    localStorage.setItem(SELECTED_ROOM_KEY, roomId)
  } catch {
    // Selection is a best-effort UI preference; SQLite remains authoritative.
  }
}
