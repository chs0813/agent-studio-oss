import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { openRoomV2Database } from './room-v2-database'

const directories: string[] = []
afterEach(() =>
  directories.splice(0).forEach((directory) => rmSync(directory, { recursive: true, force: true }))
)

function fixture(version: number, cwd: string) {
  const directory = mkdtempSync(join(tmpdir(), 'room-mixed-upgrade-'))
  directories.push(directory)
  const path = join(directory, 'rooms.sqlite')
  const db = openRoomV2Database(path)
  const at = '2026-11-08T05:00:00.000Z'
  db.prepare('INSERT INTO rooms VALUES (?, ?, ?, ?, ?, ?, ?)').run(
    'room',
    'room',
    'group',
    'active',
    JSON.stringify({ id: 'room' }),
    at,
    at
  )
  const binding = JSON.stringify({ roomId: 'room', agentId: 'a', sessionRef: 'legacy', cwd })
  db.prepare('INSERT INTO room_conversation_bindings VALUES (?, ?, ?, ?, ?, ?)').run(
    'room',
    'a',
    'claude',
    'active',
    binding,
    at
  )
  db.exec(`CREATE INDEX IF NOT EXISTS idx_room_events_claude_ai_connector_grant
    ON room_events(json_extract(event_json, '$.claudeAiConnectorsGrant.agentId'), created_at DESC)
    WHERE json_extract(event_json, '$.claudeAiConnectorsGrant.agentId') IS NOT NULL`)
  if (version === 8) {
    db.exec(`DROP TRIGGER room_conversation_bindings_insert_session_owner;
      DROP TRIGGER room_conversation_bindings_update_session_owner;
      DROP VIEW room_legacy_conversation_scopes;
      DROP TABLE room_context_policies;
      DROP TABLE room_item_conversation_bindings;
      DROP TABLE room_item_conversation_creation_claims;
      DROP TABLE room_brief_items;
      DROP TABLE room_brief_revisions;
      DROP TABLE room_brief_injections;
      DROP TABLE room_brief_generation_receipts;`)
  }
  db.exec(`PRAGMA user_version = ${version}`)
  db.close()
  return { path, binding }
}

describe('Mixed connector and Room brief schema upgrades', () => {
  it.each([
    [8, '/tmp/folder'],
    [8, '/tmp/worktrees/topic'],
    [8, '/srv/ssh/workspace'],
    [11, '/tmp/folder'],
    [11, '/tmp/worktrees/topic'],
    [11, '/srv/ssh/workspace']
  ] as const)(
    'replays additive migrations from v%s for %s and keeps old readers working',
    (version, cwd) => {
      const { path, binding } = fixture(version, cwd)
      for (let reopen = 0; reopen < 2; reopen += 1) {
        const db = openRoomV2Database(path)
        expect(db.pragma('user_version', { simple: true })).toBe(13)
        expect(
          db
            .prepare(
              "SELECT name FROM sqlite_master WHERE name IN ('room_brief_items', 'room_brief_revisions', 'room_brief_injections', 'room_brief_generation_receipts', 'room_context_policies', 'idx_room_events_claude_ai_connector_grant')"
            )
            .all()
        ).toHaveLength(6)
        expect(
          db
            .prepare('PRAGMA table_info(room_brief_injections)')
            .all()
            .some((column) => column.name === 'references_json')
        ).toBe(true)
        expect(
          db.prepare('SELECT binding_json FROM room_conversation_bindings').get()?.binding_json
        ).toBe(binding)
        db.close()
      }
      const oldReader = new DatabaseSync(path)
      expect(oldReader.prepare('PRAGMA user_version').get()?.user_version).toBeGreaterThanOrEqual(7)
      expect(
        oldReader
          .prepare(
            'SELECT binding_json FROM room_conversation_bindings WHERE room_id = ? AND agent_id = ?'
          )
          .get('room', 'a')?.binding_json
      ).toBe(binding)
      oldReader.close()
    }
  )

  it('rolls back all changes if the mixed schema fails during replay', () => {
    const { path } = fixture(8, '/tmp/folder')
    const db = new DatabaseSync(path)
    db.exec('CREATE TABLE room_item_conversation_bindings(broken TEXT)')
    db.close()
    expect(() => openRoomV2Database(path)).toThrow()
    const reopened = new DatabaseSync(path)
    expect(reopened.prepare('PRAGMA user_version').get()?.user_version).toBe(8)
    expect(
      reopened.prepare("SELECT name FROM sqlite_master WHERE name = 'room_brief_items'").get()
    ).toBeUndefined()
    reopened.close()
  })
})
