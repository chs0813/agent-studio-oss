import { RoomV2AttentionItemSchema, type RoomV2AttentionItem } from '../../shared/room-v2-types'
import type { RoomV2Database } from './room-v2-database'
import { assertRoomExists } from './room-v2-record-utils'
import type { StudioRuntimeEventStore } from '../studio-ops/studio-runtime-event-store'
import { recordRuntimeAttention } from '../studio-ops/studio-runtime-event-records'

export function putRoomAttention(
  db: RoomV2Database,
  events: StudioRuntimeEventStore,
  input: unknown
): RoomV2AttentionItem {
  const item = RoomV2AttentionItemSchema.parse(input)
  assertRoomExists(db, item.roomId)
  db.prepare(
    `INSERT INTO room_attention_items(
           attention_id, room_id, status, attention_json, updated_at
         ) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(attention_id) DO UPDATE SET
           status = excluded.status, attention_json = excluded.attention_json,
           updated_at = excluded.updated_at`
  ).run(item.id, item.roomId, item.status, JSON.stringify(item), item.updatedAt)
  recordRuntimeAttention(events, item)
  return item
}
