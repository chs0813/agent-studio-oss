import type { RoomV2Database } from './room-v2-database'

/** Same startup transaction as legacy creation recovery; this never submits a provider prompt. */
export function holdInterruptedRoomItemCreations(db: RoomV2Database, at: string): number {
  const result = db
    .prepare(`UPDATE room_item_conversation_creation_claims
    SET claim_json = json_set(claim_json, '$.state', 'needs_attention', '$.interruptedAt', ?, '$.updatedAt', ?)
    WHERE json_extract(claim_json, '$.state') = 'creating'`)
    .run(at, at)
  return Number(result.changes)
}
