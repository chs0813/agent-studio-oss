import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import Database from '../sqlite/sync-database'

type OpenClawScanStoreOptions = {
  sessionId?: string
  sessionKey?: string
}

export function writeOpenClawScanStore(
  dbPath: string,
  options: OpenClawScanStoreOptions = {}
): void {
  const sessionId = options.sessionId ?? 'agent:main:historical-sqlite-session'
  const sessionKey = options.sessionKey ?? 'agent:main:historical-sqlite-session'
  mkdirSync(join(dbPath, '..'), { recursive: true })
  const db = new Database(dbPath)
  db.exec(`
    CREATE TABLE acp_replay_sessions (
      session_id TEXT PRIMARY KEY,
      session_key TEXT NOT NULL,
      cwd TEXT,
      complete INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      next_seq INTEGER NOT NULL,
      estimated_bytes INTEGER NOT NULL
    );
    CREATE TABLE acp_replay_events (
      session_id TEXT NOT NULL,
      seq INTEGER NOT NULL,
      at INTEGER NOT NULL,
      session_key TEXT NOT NULL,
      run_id TEXT,
      update_json TEXT NOT NULL,
      estimated_bytes INTEGER NOT NULL,
      PRIMARY KEY (session_id, seq)
    );
  `)
  db.prepare(
    `INSERT INTO acp_replay_sessions VALUES (?, ?, '/repo/openclaw', 1, ?, ?, 4, 512)`
  ).run(sessionId, sessionKey, 1770000000000, 1770000003000)
  const insert = db.prepare(
    `INSERT INTO acp_replay_events
       (session_id, seq, at, session_key, run_id, update_json, estimated_bytes)
     VALUES (?, ?, ?, ?, NULL, ?, ?)`
  )
  insert.run(
    sessionId,
    0,
    1770000000000,
    sessionKey,
    JSON.stringify({
      sessionUpdate: 'user_message_chunk',
      content: { type: 'text', text: '历史问题' }
    }),
    64
  )
  insert.run(
    sessionKey,
    1,
    1770000001000,
    sessionKey,
    JSON.stringify({
      sessionUpdate: 'agent_message_chunk',
      content: { type: 'text', text: '历史回复' }
    }),
    64
  )
  insert.run(
    sessionKey,
    2,
    1770000002000,
    sessionId,
    JSON.stringify({ sessionUpdate: 'session_info_update', title: 'SQLite history' }),
    64
  )
  insert.run(
    sessionId,
    3,
    1770000003000,
    sessionId,
    JSON.stringify({ sessionUpdate: 'usage_update', used: 42, size: 200000 }),
    64
  )
  db.close()
}
