import { z } from 'zod'
import { RoomV2Schema } from '../../shared/room-v2-types'
import type { RoomV2Overview } from '../../shared/room-v2-api-types'
import type { RoomV2Database } from './room-v2-database'

const overviewRowSchema = z.object({
  value_json: z.string(),
  member_count: z.number(),
  latest_sequence: z.number(),
  read_sequence: z.number()
})

export function listRoomOverviews(
  db: RoomV2Database,
  readerId: string,
  includeArchived: boolean
): RoomV2Overview[] {
  const rows = z.array(overviewRowSchema).parse(
    db
      .prepare(
        `SELECT r.room_json AS value_json,
           (SELECT COUNT(*) FROM room_members m
             WHERE m.room_id = r.room_id AND m.status = 'active') AS member_count,
           COALESCE((SELECT MAX(e.sequence) FROM room_events e
             WHERE e.room_id = r.room_id), 0) AS latest_sequence,
           COALESCE((SELECT rm.sequence FROM room_read_markers rm
             WHERE rm.room_id = r.room_id
               AND rm.reader_kind = 'operator'
               AND rm.reader_id = ?), 0) AS read_sequence
         FROM rooms r
         WHERE (? = 1 OR r.status = 'active')
         ORDER BY r.updated_at DESC, r.room_id DESC`
      )
      .all(readerId, includeArchived ? 1 : 0)
  )
  return rows.map((row) => ({
    room: RoomV2Schema.parse(JSON.parse(row.value_json)),
    memberCount: row.member_count,
    latestSequence: row.latest_sequence,
    readSequence: row.read_sequence,
    unreadCount: Math.max(0, row.latest_sequence - row.read_sequence)
  }))
}
