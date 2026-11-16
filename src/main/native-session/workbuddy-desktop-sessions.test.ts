import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import SyncDatabase from '../sqlite/sync-database'
import { readSqliteDatabase } from '../sqlite/read-sqlite-database'
import { WorkBuddyAcpSessionAdapter } from './workbuddy-acp'
import {
  getWorkBuddyDesktopSession,
  listWorkBuddyDesktopSessions
} from './workbuddy-desktop-sessions'

const roots: string[] = []
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'studio-workbuddy-desktop-'))
  roots.push(root)
  const path = join(root, 'workbuddy.db')
  const db = new SyncDatabase(path)
  db.exec(`CREATE TABLE sessions (
    id TEXT PRIMARY KEY, cwd TEXT NOT NULL, title TEXT, custom_title TEXT,
    model TEXT, thought_level TEXT, permission_mode TEXT, expert_id TEXT, expert_runtime_identity TEXT, expert_marketplace TEXT,
    created_at INTEGER, updated_at INTEGER, last_activity_at INTEGER,
    deleted_at INTEGER, status TEXT, session_settings TEXT
  )`)
  const insert = db.prepare(`INSERT INTO sessions
    (id,cwd,title,custom_title,model,thought_level,permission_mode,expert_id,
      created_at,updated_at,last_activity_at,deleted_at,status,session_settings)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
  insert.run(
    'existing-native',
    '/original/workspace',
    'Generated title',
    'Human title',
    'custom-local:agent-gateway/existing-model',
    'disabled',
    'fullAccess',
    'original-expert',
    100,
    200,
    300,
    null,
    'completed',
    '{"credential":"must-never-leave-reader"}'
  )
  insert.run(
    'second-native',
    '/original/other',
    'Second title',
    null,
    'deepseek-v4.1-flash',
    'high',
    'bypassPermissions',
    null,
    100,
    200,
    null,
    null,
    'error',
    null
  )
  insert.run(
    'deleted-native',
    '/original/workspace',
    'Deleted title',
    null,
    null,
    null,
    null,
    null,
    100,
    400,
    500,
    600,
    'completed',
    null
  )
  db.prepare(
    'UPDATE sessions SET expert_runtime_identity = ?, expert_marketplace = ? WHERE id = ?'
  ).run('expert-v2:original-runtime-reference', 'experts', 'existing-native')
  db.close()
  return path
}

describe('WorkBuddy original desktop metadata', () => {
  it('keeps original IDs, titles, model IDs and native permission/thinking values', async () => {
    const path = await fixture()
    const session = getWorkBuddyDesktopSession(path, 'existing-native')
    expect(session).toEqual({
      sessionId: 'existing-native',
      cwd: '/original/workspace',
      displayName: 'Human title',
      model: 'custom-local:agent-gateway/existing-model',
      effort: 'disabled',
      permissionMode: 'fullAccess',
      expertId: 'original-expert',
      expertRuntimeIdentity: 'expert-v2:original-runtime-reference',
      expertMarketplace: 'experts',
      createdAtMs: 100,
      updatedAtMs: 200,
      lastActivityAtMs: 300,
      deletedAtMs: null,
      desktopStatus: 'completed'
    })
    expect(JSON.stringify(session)).not.toContain('credential')
    expect(session).not.toHaveProperty('turnId')
    expect(session).not.toHaveProperty('transcriptPath')
  })

  it('lists original visible rows in activity order using bounded pagination', async () => {
    const path = await fixture()
    expect(listWorkBuddyDesktopSessions(path, { limit: 1 })).toEqual([
      expect.objectContaining({ sessionId: 'existing-native' })
    ])
    expect(listWorkBuddyDesktopSessions(path, { limit: 1, offset: 1 })).toEqual([
      expect.objectContaining({ sessionId: 'second-native', displayName: 'Second title' })
    ])
    expect(listWorkBuddyDesktopSessions(path, { limit: 1, offset: 2 })).toEqual([])
  })

  it('reads deletion provenance without treating it as a native archive or process status', async () => {
    const path = await fixture()
    expect(getWorkBuddyDesktopSession(path, 'deleted-native')).toMatchObject({
      deletedAtMs: 600,
      model: null,
      effort: null,
      permissionMode: null
    })
    expect(getWorkBuddyDesktopSession(path, 'deleted-native')).not.toHaveProperty('archived')
  })

  it('preserves exact provider IDs and working paths including significant whitespace', async () => {
    const path = await fixture()
    const db = new SyncDatabase(path)
    db.exec(
      "UPDATE sessions SET id='native-id ',cwd='/original/work space ' WHERE id='existing-native'"
    )
    db.close()
    expect(getWorkBuddyDesktopSession(path, 'native-id ')).toMatchObject({
      sessionId: 'native-id ',
      cwd: '/original/work space '
    })
  })

  it('parameterizes native IDs and never substitutes a different session', async () => {
    const path = await fixture()
    expect(getWorkBuddyDesktopSession(path, "' OR 1=1 --")).toBeNull()
    expect(getWorkBuddyDesktopSession(path, 'not-found')).toBeNull()
    expect(() => getWorkBuddyDesktopSession(path, '')).toThrow('workbuddy_desktop_query_invalid')
  })

  it('connects original metadata to adapter facts without claiming a live process or sandbox', async () => {
    const path = await fixture()
    const adapter = new WorkBuddyAcpSessionAdapter({
      resolveRuntime: async () => {
        throw new Error('metadata must not launch runtime')
      },
      readDesktopSession: (sessionId) => getWorkBuddyDesktopSession(path, sessionId)
    })
    expect(adapter.getRuntimeFacts('existing-native')).toMatchObject({
      sessionId: 'existing-native',
      source: 'session.summary',
      model: 'custom-local:agent-gateway/existing-model',
      approvalPolicy: 'fullAccess',
      sandbox: null
    })
    expect(adapter.getRuntimeFacts('not-found')).toBeNull()
    expect(adapter.getRuntimeFacts('')).toBeNull()
    await adapter.close()
  })

  it('refuses metadata returned for another original SID instead of displaying its model', async () => {
    const path = await fixture()
    const adapter = new WorkBuddyAcpSessionAdapter({
      resolveRuntime: async () => {
        throw new Error('must not launch')
      },
      readDesktopSession: () => getWorkBuddyDesktopSession(path, 'existing-native')
    })
    expect(() => adapter.getRuntimeFacts('second-native')).toThrow(
      'native_session_binding_conflict'
    )
    await adapter.close()
  })

  it('rejects invalid pagination before opening or creating any database', async () => {
    const path = join(tmpdir(), 'not-created-workbuddy-query.db')
    for (const options of [
      { limit: 0 },
      { limit: Infinity },
      { limit: -1 },
      { limit: 1.5 },
      { limit: 1, offset: -1 },
      { limit: 1, offset: 0.5 }
    ]) {
      expect(() => listWorkBuddyDesktopSessions(path, options)).toThrow(
        'workbuddy_desktop_query_invalid'
      )
    }
  })

  it('leaves original data unchanged and cannot write through the shared readonly seam', async () => {
    const path = await fixture()
    const before = await readFile(path)
    listWorkBuddyDesktopSessions(path, { limit: 10 })
    getWorkBuddyDesktopSession(path, 'existing-native')
    expect(() =>
      readSqliteDatabase({ dbPath: path, read: (db) => db.exec('DELETE FROM sessions') })
    ).toThrow()
    expect(await readFile(path)).toEqual(before)
    expect(listWorkBuddyDesktopSessions(path, { limit: 10 })).toHaveLength(2)
  })

  it('fails explicitly when the original store or required schema is absent', async () => {
    const path = await fixture()
    expect(() => listWorkBuddyDesktopSessions(`${path}.missing`, { limit: 10 })).toThrow(
      'does not exist'
    )
    const db = new SyncDatabase(path)
    db.exec('ALTER TABLE sessions RENAME COLUMN model TO old_model')
    db.close()
    expect(() => getWorkBuddyDesktopSession(path, 'existing-native')).toThrow('no such column')
  })

  it('reports malformed metadata without exporting a raw record or credential field', async () => {
    const path = await fixture()
    const db = new SyncDatabase(path)
    db.exec("UPDATE sessions SET cwd='' WHERE id='existing-native'")
    db.close()
    expect(() => getWorkBuddyDesktopSession(path, 'existing-native')).toThrow(
      'workbuddy_desktop_metadata_invalid'
    )
  })
})
