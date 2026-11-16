import type { RoomBriefReference } from './room-v2-brief-items'
import { z } from 'zod'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import type { RoomBrief } from '../../shared/room-v2-brief'
import { RoomV2ContextSnapshotSchema } from '../../shared/room-v2-types'
import type { RoomV2Database } from './room-v2-database'

/** Stores references, not another copy of the brief; retries reconstruct the exact original prefix. */
export function roomBriefDeliveryPrefix(
  db: RoomV2Database,
  roomId: string,
  agentId: string,
  eventId: string,
  read: () => RoomBrief | null,
  references: () => RoomBriefReference[],
  binding?: NativeSessionBinding
): string {
  let row = db
    .prepare(
      'SELECT snapshot_id, references_json FROM room_brief_injections WHERE room_id = ? AND agent_id = ? AND event_id = ?'
    )
    .get(roomId, agentId, eventId)
  if (!row && binding) {
    const saved = db
      .prepare(`SELECT binding_json FROM room_conversation_bindings WHERE room_id = ? AND agent_id = ?
      AND provider = ? AND json_extract(binding_json, '$.sessionRef') = ? UNION ALL
      SELECT binding_json FROM room_item_conversation_bindings WHERE room_id = ? AND agent_id = ?
      AND provider = ? AND json_extract(binding_json, '$.sessionRef') = ?`)
      .get(
        roomId,
        agentId,
        binding.agent,
        binding.sessionId,
        roomId,
        agentId,
        binding.agent,
        binding.sessionId
      )
    const cursor =
      saved &&
      z.object({ lastDeliveredSequence: z.number() }).parse(JSON.parse(String(saved.binding_json)))
    if (!cursor || cursor.lastDeliveredSequence !== 0) {
      return ''
    }
    const brief = read()
    if (!brief) {
      return ''
    }
    db.prepare(`INSERT INTO room_brief_injections(room_id, agent_id, event_id, provider, session_ref, snapshot_id, references_json)
      VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`).run(
      roomId,
      agentId,
      eventId,
      binding.agent,
      binding.sessionId,
      brief.id,
      JSON.stringify(references())
    )
    row = db
      .prepare(
        'SELECT snapshot_id, references_json FROM room_brief_injections WHERE room_id = ? AND agent_id = ? AND event_id = ?'
      )
      .get(roomId, agentId, eventId)
  }
  if (!row) {
    return ''
  }
  const snapshot = db
    .prepare(
      'SELECT snapshot_json FROM room_context_snapshots WHERE room_id = ? AND snapshot_id = ?'
    )
    .get(roomId, row.snapshot_id)
  if (!snapshot) {
    throw new Error('room_brief_snapshot_missing')
  }
  const brief = RoomV2ContextSnapshotSchema.parse(JSON.parse(String(snapshot.snapshot_json)))
  return `[Room brief ${brief.id}]\n${brief.summary}\n[Open items] ${String(row.references_json)}\n\n`
}
