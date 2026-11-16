import type { RoomV2Database } from './room-v2-database'
import { readJsonList } from './room-v2-record-utils'
import { RoomV2EventSchema } from '../../shared/room-v2-types'

export function readLatestClaudeAiConnectorGrant(db: RoomV2Database, agentId: string) {
  return (
    readJsonList(
      db,
      `SELECT event_json AS value_json FROM room_events
    WHERE json_extract(event_json, '$.claudeAiConnectorsGrant.agentId') IS NOT NULL
      AND json_extract(event_json, '$.claudeAiConnectorsGrant.agentId') = ?
    ORDER BY created_at DESC, rowid DESC LIMIT 1`,
      [agentId],
      RoomV2EventSchema
    )[0] ?? null
  )
}
