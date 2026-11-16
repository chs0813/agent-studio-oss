import type { RoomV2Database } from './room-v2-database'

export type JsonRow = { value_json: string }

export function readJson<T>(
  db: RoomV2Database,
  sql: string,
  params: readonly (string | number)[],
  schema: { parse(value: unknown): T }
): T | null {
  const row = db.prepare(sql).get(...params) as JsonRow | undefined
  return row ? schema.parse(JSON.parse(row.value_json)) : null
}

export function readJsonList<T>(
  db: RoomV2Database,
  sql: string,
  params: readonly (string | number)[],
  schema: { parse(value: unknown): T }
): T[] {
  const rows = db.prepare(sql).all(...params) as JsonRow[]
  return rows.map((row) => schema.parse(JSON.parse(row.value_json)))
}

export function assertRoomExists(db: RoomV2Database, roomId: string): void {
  const row = db.prepare('SELECT 1 AS found FROM rooms WHERE room_id = ?').get(roomId)
  if (!row) {
    throw new Error('room_not_found')
  }
}
