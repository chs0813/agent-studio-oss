import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import Database from '../sqlite/sync-database'
import { RoomV2RegistryContextResolver } from './room-v2-registry-context'
import { resolveWorkBuddyOwner } from './room-v2-workbuddy-owner'
import { roomNativeSessionBinding } from './room-v2-native-context'

const roots: string[] = []
afterEach(() => roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true })))

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'room-workbuddy-owner-'))
  roots.push(root)
  const db = new Database(join(root, 'workbuddy.db'))
  db.exec(`CREATE TABLE sessions (
    id TEXT PRIMARY KEY, cwd TEXT, title TEXT, custom_title TEXT,
    model TEXT, thought_level TEXT, permission_mode TEXT, expert_id TEXT,
    expert_runtime_identity TEXT, expert_marketplace TEXT,
    created_at INTEGER, updated_at INTEGER, last_activity_at INTEGER,
    deleted_at INTEGER, status TEXT, session_settings TEXT
  )`)
  db.prepare(`INSERT INTO sessions (id,cwd,created_at,updated_at,session_settings)
    VALUES (?,?,?,?,?)`).run('original-private', root, 1, 2, 'private-payload')
  db.close()
  return root
}

it('verifies an original WorkBuddy identity and seeds a distinct Room binding without private payload', () => {
  const root = fixture()
  const resolver = new RoomV2RegistryContextResolver({
    listAgents: () => [
      {
        id: 'stable-workbuddy',
        system: 'workbuddy',
        displayName: 'WorkBuddy position',
        workspaceId: 'folder-project',
        workspacePath: root,
        createdAt: '2026-10-10T00:00:00Z',
        lastOpenedAt: null,
        tabId: null,
        providerSession: { key: 'session_id', id: 'original-private' }
      }
    ],
    isLocalWorkspace: () => true,
    resolveNativeOwner: () => ({ provider: 'workbuddy', home: root, profile: null })
  })
  const context = resolver.resolve('stable-workbuddy')
  expect(context).toMatchObject({ provider: 'workbuddy', sourceSessionId: 'original-private' })
  if (!context) {
    throw new Error('Expected verified context')
  }
  expect(roomNativeSessionBinding('stable-workbuddy', 'separate-room', context)).toMatchObject({
    agent: 'workbuddy',
    managedAgentId: 'stable-workbuddy',
    sessionId: 'separate-room',
    sourceSessionId: 'original-private'
  })
  expect(JSON.stringify(context)).not.toContain('private-payload')
})

it.each(['missing', 'deleted'] as const)(
  'does not accept a %s native WorkBuddy identity',
  (kind) => {
    const root = fixture()
    if (kind === 'deleted') {
      const db = new Database(join(root, 'workbuddy.db'))
      db.prepare('UPDATE sessions SET deleted_at=3 WHERE id=?').run('original-private')
      db.close()
    }
    expect(() =>
      resolveWorkBuddyOwner(root, {
        key: 'session_id',
        id: kind === 'missing' ? 'unknown' : 'original-private'
      })
    ).toThrow('room_native_session_missing')
  }
)

it('verifies an SDK-owned original transcript before App indexing, without a second writer', () => {
  const root = fixture()
  const folder = join(root, 'projects', 'native-project')
  mkdirSync(folder, { recursive: true })
  const path = join(folder, 'sdk-original.jsonl')
  writeFileSync(path, `${JSON.stringify({ type: 'session-meta', sessionId: 'sdk-original' })}\n`)
  expect(resolveWorkBuddyOwner(root, { key: 'session_id', id: 'sdk-original' })).toEqual({
    root: realpathSync(root),
    profile: null,
    store: realpathSync(path)
  })
  writeFileSync(path, `${JSON.stringify({ type: 'session-meta', sessionId: 'foreign' })}\n`)
  expect(() => resolveWorkBuddyOwner(root, { key: 'session_id', id: 'sdk-original' })).toThrow(
    'room_native_session_mismatch'
  )
  expect(() => resolveWorkBuddyOwner(root, { key: 'session_id', id: '../sdk-original' })).toThrow(
    'room_native_session_invalid'
  )
})
