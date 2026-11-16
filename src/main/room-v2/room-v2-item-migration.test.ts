import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { RoomV2ConversationBindingSchema, RoomV2Schema } from '../../shared/room-v2-types'
import { openRoomV2Database } from './room-v2-database'
import { migrateRoomItemConversations } from './room-v2-item-migration'

const directories: string[] = []
afterEach(() =>
  directories.splice(0).forEach((path) => rmSync(path, { recursive: true, force: true }))
)
const at = '2026-11-08T04:00:00.000Z'
const room = {
  schemaVersion: 2,
  id: 'room',
  idempotencyKey: 'room',
  kind: 'group',
  title: 'Room',
  status: 'active',
  defaultPolicy: 'mention_only',
  createdBy: { kind: 'operator', id: 'owner' },
  createdAt: at,
  updatedAt: at
}
const binding = {
  schemaVersion: 2,
  roomId: 'room',
  agentId: 'agent',
  provider: 'hermes',
  sessionRef: 'legacy-session',
  status: 'active',
  capabilityEpoch: 1,
  lastDeliveredSequence: 7,
  updatedAt: at
}

function legacyDatabase() {
  const directory = mkdtempSync(join(tmpdir(), 'room-item-migration-'))
  directories.push(directory)
  const path = join(directory, 'room.sqlite')
  const db = openRoomV2Database(path)
  db.exec(`DROP TRIGGER room_conversation_bindings_insert_session_owner;
    DROP TRIGGER room_conversation_bindings_update_session_owner;
    DROP VIEW room_legacy_conversation_scopes;
    DROP TABLE room_context_policies; DROP TABLE room_item_conversation_bindings;
    DROP TABLE room_item_conversation_creation_claims; PRAGMA user_version = 7;`)
  db.prepare('INSERT INTO rooms VALUES (?, ?, ?, ?, ?, ?, ?)').run(
    'room',
    'room',
    'group',
    'active',
    JSON.stringify(room),
    at,
    at
  )
  db.prepare('INSERT INTO room_conversation_bindings VALUES (?, ?, ?, ?, ?, ?)').run(
    'room',
    'agent',
    'hermes',
    'active',
    JSON.stringify(binding),
    at
  )
  db.close()
  return path
}

describe('Additive Room item migration', () => {
  it('is repeatable and retains the original columns and JSON for old readers and writers', () => {
    const path = legacyDatabase()
    const db = openRoomV2Database(path)
    try {
      migrateRoomItemConversations(db)
      expect(
        db.prepare('SELECT conversation_scope FROM room_legacy_conversation_scopes').get()
      ).toEqual({ conversation_scope: 'legacy' })
      expect(db.prepare('PRAGMA table_info(room_conversation_bindings)').all()).toHaveLength(6)
    } finally {
      db.close()
    }
    // Frozen pre-R22 SQL and strict JSON contracts; no R22 reader participates here.
    const old = new DatabaseSync(path)
    try {
      expect(
        RoomV2Schema.parse(
          JSON.parse(String(old.prepare('SELECT room_json FROM rooms').get()?.room_json))
        )
      ).toEqual(room)
      expect(
        RoomV2ConversationBindingSchema.parse(
          JSON.parse(
            String(
              old
                .prepare(
                  'SELECT binding_json FROM room_conversation_bindings WHERE room_id = ? AND agent_id = ?'
                )
                .get('room', 'agent')?.binding_json
            )
          )
        )
      ).toEqual(binding)
      old
        .prepare('INSERT INTO room_conversation_bindings VALUES (?, ?, ?, ?, ?, ?)')
        .run(
          'room',
          'second-agent',
          'hermes',
          'active',
          JSON.stringify({ ...binding, agentId: 'second-agent', sessionRef: 'second' }),
          at
        )
      expect(
        old.prepare('SELECT COUNT(*) AS count FROM room_legacy_conversation_scopes').get()?.count
      ).toBe(2)
    } finally {
      old.close()
    }
  })

  it('rolls back every new object and the schema version when migration fails midway', () => {
    const path = legacyDatabase()
    const blocker = new DatabaseSync(path)
    blocker.exec('CREATE TABLE room_item_conversation_bindings(invalid_column TEXT)')
    blocker.close()
    expect(() => openRoomV2Database(path)).toThrow()
    const db = new DatabaseSync(path)
    try {
      expect(db.prepare('PRAGMA user_version').get()?.user_version).toBe(7)
      expect(
        db
          .prepare(
            "SELECT name FROM sqlite_master WHERE name IN ('room_context_policies', 'room_legacy_conversation_scopes')"
          )
          .all()
      ).toEqual([])
      expect(
        db.prepare('SELECT binding_json FROM room_conversation_bindings').get()?.binding_json
      ).toBe(JSON.stringify(binding))
      db.exec('DROP TABLE room_item_conversation_bindings')
    } finally {
      db.close()
    }
    openRoomV2Database(path).close()
  })
})
