import { z } from 'zod'
import type { RoomV2Database } from './room-v2-database'

const rowSchema = z.object({ roomId: z.string(), agentId: z.string(), sessionId: z.string() })
/** Retired threads retain their original delivery receipts; never reassign them to the new thread. */
export function readRoomUsageSessions(db: RoomV2Database, since: string, allSystems = false) {
  const current = db
    .prepare(`SELECT room_id AS roomId, agent_id AS agentId,
    json_extract(binding_json, '$.sessionRef') AS sessionId FROM room_conversation_bindings
    WHERE (? = 1 OR provider = 'claude') LIMIT 10001`)
    .all(allSystems ? 1 : 0)
    .map((row) => rowSchema.parse(row))
  const historical = db
    .prepare(`SELECT DISTINCT room_id AS roomId, agent_id AS agentId,
    json_extract(delivery_json, '$.nativeSessionRef') AS sessionId FROM room_deliveries
    WHERE updated_at >= ? AND json_type(delivery_json, '$.nativeSessionRef') = 'text'
    ORDER BY updated_at DESC LIMIT 10001`)
    .all(since)
    .map((row) => rowSchema.parse(row))
  return {
    rows: [...current.slice(0, 10000), ...historical.slice(0, 10000)],
    truncated: current.length > 10000 || historical.length > 10000
  }
}
