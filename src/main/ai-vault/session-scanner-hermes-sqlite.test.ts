import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import Database from '../sqlite/sync-database'
import { discoverHermesSessions, dedupeHermesSessions } from './session-scanner-hermes-discovery'
import { parseHermesSessionFile } from './session-scanner-hermes-parser'
import {
  buildHermesSqliteCandidatePath,
  splitHermesSqliteCandidate
} from './session-scanner-hermes-sqlite-paths'
import { scanAiVaultSessions } from './session-scanner'
import { readAiVaultFirstUserPrompt } from './session-first-user-prompt-read'
import { withFullFirstUserPromptCapture } from './session-scanner-first-user-prompt-capture'
import { createSessionParseStats, parseAgentSessionFileCached } from './session-scanner-parse-cache'
import type { AiVaultScanIssue } from '../../shared/ai-vault-types'
import type { TranscriptMessage } from './session-transcript-consumers'

const homes: string[] = []
afterEach(() => {
  for (const home of homes.splice(0)) {
    rmSync(home, { recursive: true, force: true })
  }
})

function fixture() {
  const home = mkdtempSync(join(tmpdir(), 'studio-hermes-directory-'))
  homes.push(home)
  const sessions = join(home, 'sessions')
  mkdirSync(sessions)
  const dbPath = join(home, 'state.db')
  const db = new Database(dbPath)
  db.exec(`PRAGMA journal_mode = WAL;
    CREATE TABLE sessions (id TEXT PRIMARY KEY, title TEXT, model TEXT, cwd TEXT,
      started_at REAL, ended_at REAL, input_tokens INTEGER, output_tokens INTEGER,
      archived INTEGER, message_count INTEGER, parent_session_id TEXT);
    CREATE TABLE messages (id INTEGER PRIMARY KEY, session_id TEXT, role TEXT,
      content TEXT, timestamp REAL, active INTEGER, compacted INTEGER);
    CREATE INDEX idx_messages_session_id ON messages(session_id);
    INSERT INTO sessions VALUES ('native', 'Original title', 'gateway/auto', '/workspace',
      1791676800, NULL, 12, 8, 0, 8, NULL);
    INSERT INTO sessions VALUES ('child', 'Compression continuation', 'gateway/auto', '/workspace',
      1791676900, NULL, 0, 0, 0, 0, 'native');`)
  for (let id = 1; id <= 8; id++) {
    db.prepare('INSERT INTO messages VALUES (?, ?, ?, ?, ?, 1, 0)').run(
      id,
      'native',
      id % 2 ? 'user' : 'assistant',
      `turn ${id}`,
      1791676800 + id
    )
  }
  return { home, sessions, db, dbPath }
}

it('discovers SQLite-only root threads, reads bounded previews and retains full consumers', async () => {
  const { sessions, db, dbPath } = fixture()
  try {
    const issues: AiVaultScanIssue[] = []
    const discovery = await discoverHermesSessions({ rootDir: sessions, limit: 10, issues })
    expect(issues).toEqual([])
    expect(discovery.files).toHaveLength(1)
    const file = discovery.files[0]!
    expect(file.path).toBe(buildHermesSqliteCandidatePath(dbPath, 'native'))
    const session = await parseHermesSessionFile(file)
    expect(session).toMatchObject({
      sessionId: 'native',
      title: 'Original title',
      model: 'gateway/auto',
      cwd: '/workspace',
      messageCount: 8,
      totalTokens: 20,
      providerArchived: false
    })
    expect(session?.previewMessages.map((message) => message.text)).toEqual([
      'turn 4',
      'turn 5',
      'turn 6',
      'turn 7',
      'turn 8'
    ])
    const messages: TranscriptMessage[] = []
    await parseHermesSessionFile(file, process.platform, {
      active: true,
      push: (message) => messages.push(message)
    })
    expect(messages.map((message) => message.text)).toEqual(
      Array.from({ length: 8 }, (_, index) => `turn ${index + 1}`)
    )
    expect(
      (await withFullFirstUserPromptCapture(() => parseHermesSessionFile(file)))?.firstUserPrompt
    ).toBe('turn 1')
    expect(
      await readAiVaultFirstUserPrompt({
        agent: 'hermes',
        filePath: file.path,
        sessionId: 'native'
      })
    ).toEqual({ prompt: 'turn 1' })
    expect(db.prepare('SELECT archived FROM sessions WHERE id = ?').get('native')).toEqual({
      archived: 0
    })
  } finally {
    db.close()
  }
})

it('invalidates cached archive state after a WAL-only native change', async () => {
  const { sessions, db } = fixture()
  try {
    const scan = () => discoverHermesSessions({ rootDir: sessions, limit: 10, issues: [] })
    const before = (await scan()).files[0]!
    const stats = createSessionParseStats()
    expect(
      (
        await parseAgentSessionFileCached(
          { agent: 'hermes', file: before, codexHome: null },
          process.platform,
          stats
        )
      )?.providerArchived
    ).toBe(false)
    db.prepare('UPDATE sessions SET archived = 1 WHERE id = ?').run('native')
    const after = (await scan()).files[0]!
    expect(after.sidecar).not.toEqual(before.sidecar)
    expect(
      (
        await parseAgentSessionFileCached(
          { agent: 'hermes', file: after, codexHome: null },
          process.platform,
          stats
        )
      )?.providerArchived
    ).toBe(true)
  } finally {
    db.close()
  }
})

it('prefers native SQLite over duplicate JSON while preserving unmigrated history and profile identity', async () => {
  const { sessions, db, home } = fixture()
  try {
    for (const id of ['native', 'legacy']) {
      writeFileSync(
        join(sessions, `session_${id}.json`),
        JSON.stringify({
          session_id: id,
          display_name: `Legacy ${id}`,
          model: 'old-model',
          cwd: '/workspace',
          messages: [{ role: 'user', content: 'Legacy history' }]
        })
      )
    }
    const result = await scanAiVaultSessions({
      agents: ['hermes'],
      hermesSessionsDir: sessions,
      hermesProfilesDir: join(home, 'no-profiles'),
      limit: 20
    })
    expect(result.issues).toEqual([])
    expect(
      (await discoverHermesSessions({ rootDir: sessions, limit: 10, issues: [] })).files
    ).toHaveLength(2)
    expect(result.sessions).toHaveLength(2)
    expect(result.sessions.find((entry) => entry.sessionId === 'native')?.model).toBe(
      'gateway/auto'
    )
    expect(result.sessions.find((entry) => entry.sessionId === 'legacy')?.title).toBe(
      'Legacy legacy'
    )
    const native = result.sessions.find((entry) => entry.sessionId === 'native')!
    const otherProfile = { ...native, filePath: join(home, 'profiles/other/state.db#native') }
    expect(dedupeHermesSessions([native, otherProfile])).toHaveLength(2)
  } finally {
    db.close()
  }
})

it('retains read-only directory support when the original schema has no archive flag', async () => {
  const { sessions, db } = fixture()
  try {
    db.exec('ALTER TABLE sessions DROP COLUMN archived')
    const file = (await discoverHermesSessions({ rootDir: sessions, limit: 10, issues: [] }))
      .files[0]!
    const session = await parseHermesSessionFile(file)
    expect(session?.sessionId).toBe('native')
    expect(session?.providerArchived).toBeUndefined()
  } finally {
    db.close()
  }
})

it('validates SQLite candidate identity without confusing arbitrary files for native stores', () => {
  expect(splitHermesSqliteCandidate('/profile/state.db#thread%2Fone')).toEqual({
    dbPath: '/profile/state.db',
    sessionId: 'thread/one'
  })
  for (const path of ['/profile/other.db#native', '/profile/state.db#', '/profile/state.db#%XX']) {
    expect(splitHermesSqliteCandidate(path)).toBeNull()
  }
})

it('preserves original branch/reset conversations while hiding compression and delegate rows', async () => {
  const { sessions, db } = fixture()
  try {
    db.exec(`ALTER TABLE sessions ADD COLUMN model_config TEXT;
      ALTER TABLE sessions ADD COLUMN end_reason TEXT;
      ALTER TABLE sessions ADD COLUMN session_key TEXT;
      UPDATE sessions SET end_reason = 'compression' WHERE id = 'native';
      INSERT INTO sessions (id, started_at, parent_session_id, model_config)
        VALUES ('branch', 1791677100, 'native', '{"_branched_from":"native"}'),
          ('reset', 1791677200, 'native', '{"_reset_from":"native"}'),
          ('delegate', 1791677300, 'native', '{"_delegate_from":"native"}');`)
    const files = (await discoverHermesSessions({ rootDir: sessions, limit: 10, issues: [] })).files
    expect(files.map((file) => splitHermesSqliteCandidate(file.path)?.sessionId).sort()).toEqual([
      'branch',
      'child',
      'reset'
    ])
  } finally {
    db.close()
  }
})

it('uses the original first user ask when native title is absent, rather than a recent preview', async () => {
  const { sessions, db } = fixture()
  try {
    db.prepare('UPDATE sessions SET title = NULL WHERE id = ?').run('native')
    const file = (await discoverHermesSessions({ rootDir: sessions, limit: 10, issues: [] }))
      .files[0]!
    expect((await parseHermesSessionFile(file))?.title).toBe('turn 1')
  } finally {
    db.close()
  }
})

it('projects the preferred native compression tip and its current model rather than stale root metadata', async () => {
  const { sessions, db } = fixture()
  try {
    db.exec(`ALTER TABLE sessions ADD COLUMN model_config TEXT;
      ALTER TABLE sessions ADD COLUMN end_reason TEXT;
      UPDATE sessions SET end_reason = 'compression', ended_at = 1791676900 WHERE id = 'native';
      UPDATE sessions SET model = 'gateway/current', title = 'Current title' WHERE id = 'child';
      INSERT INTO sessions (id, started_at, ended_at, parent_session_id, end_reason)
        VALUES ('closed-child', 1791677000, 1791677100, 'native', 'user');`)
    const files = (await discoverHermesSessions({ rootDir: sessions, limit: 10, issues: [] })).files
    expect(files).toHaveLength(1)
    const file = files[0]!
    expect(splitHermesSqliteCandidate(file.path)?.sessionId).toBe('child')
    expect(await parseHermesSessionFile(file)).toMatchObject({
      sessionId: 'child',
      model: 'gateway/current',
      title: 'Current title'
    })
  } finally {
    db.close()
  }
})
