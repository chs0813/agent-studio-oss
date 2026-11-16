import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { writeOpenClawScanStore } from '../ai-vault/session-scanner-openclaw-sqlite-fixtures'
import { readOpenClawSqliteNativeChatHistory } from './openclaw-sqlite-history'

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true })
  }
})

describe('readOpenClawSqliteNativeChatHistory', () => {
  it('keeps earlier turns after ACP replay rotates to the latest turn', () => {
    const stateDir = mkdtempSync(join(tmpdir(), 'orca-openclaw-full-history-'))
    roots.push(stateDir)
    const sessionKey = 'agent:main:studio-managed-agent-history'
    writeOpenClawScanStore(join(stateDir, 'state', 'openclaw.sqlite'))
    const agentDir = join(stateDir, 'agents', 'main', 'agent')
    mkdirSync(agentDir, { recursive: true })
    const db = new DatabaseSync(join(agentDir, 'openclaw-agent.sqlite'))
    db.exec(`
      CREATE TABLE session_windows (session_id TEXT, session_key TEXT, updated_at INTEGER);
      CREATE TABLE transcript_events (session_id TEXT, seq INTEGER, event_json TEXT, created_at INTEGER);
      CREATE TABLE session_transcript_active_events (session_id TEXT, active_position INTEGER, event_seq INTEGER);
    `)
    db.prepare('INSERT INTO session_windows VALUES (?, ?, ?)').run('window-1', sessionKey, 10)
    const events = [
      { role: 'user', content: '[Working directory: ~/test]\n\nfirst question' },
      { role: 'assistant', content: [{ type: 'text', text: 'first answer' }] },
      { role: 'user', content: 'second question' },
      { role: 'assistant', content: [{ type: 'text', text: 'second answer' }] }
    ]
    for (const [index, message] of events.entries()) {
      db.prepare('INSERT INTO transcript_events VALUES (?, ?, ?, ?)').run(
        'window-1',
        index,
        JSON.stringify({ type: 'message', message }),
        index + 1
      )
      db.prepare('INSERT INTO session_transcript_active_events VALUES (?, ?, ?)').run(
        'window-1',
        index,
        index
      )
    }
    db.close()

    const history = readOpenClawSqliteNativeChatHistory(stateDir, sessionKey, 10)
    expect(history?.map((message) => message.blocks[0])).toEqual([
      { type: 'text', text: 'first question' },
      { type: 'text', text: 'first answer' },
      { type: 'text', text: 'second question' },
      { type: 'text', text: 'second answer' }
    ])
  })

  it('reads the 2026.9.1 ACP replay ledger in chronological order', () => {
    const stateDir = mkdtempSync(join(tmpdir(), 'orca-openclaw-replay-'))
    roots.push(stateDir)
    writeOpenClawScanStore(join(stateDir, 'state', 'openclaw.sqlite'))

    const history = readOpenClawSqliteNativeChatHistory(
      stateDir,
      'agent:main:historical-sqlite-session',
      10
    )

    expect(history).toHaveLength(2)
    expect(history?.map((message) => message.role)).toEqual(['user', 'assistant'])
    expect(history?.[0]?.blocks).toEqual([{ type: 'text', text: '历史问题' }])
    expect(history?.[1]?.blocks).toEqual([{ type: 'text', text: '历史回复' }])
  })

  it('returns null when the replay ledger has no matching session', () => {
    const stateDir = mkdtempSync(join(tmpdir(), 'orca-openclaw-replay-missing-'))
    roots.push(stateDir)
    writeOpenClawScanStore(join(stateDir, 'state', 'openclaw.sqlite'))

    expect(readOpenClawSqliteNativeChatHistory(stateDir, 'agent:main:missing', 10)).toBeNull()
  })

  it('rejects a SQLite store without the 2026.9.1 ACP replay ledger', () => {
    const stateDir = mkdtempSync(join(tmpdir(), 'orca-openclaw-replay-invalid-'))
    roots.push(stateDir)
    const dbPath = join(stateDir, 'state', 'openclaw.sqlite')
    mkdirSync(join(stateDir, 'state'), { recursive: true })
    const db = new DatabaseSync(dbPath)
    db.exec('CREATE TABLE unrelated (id TEXT PRIMARY KEY)')
    db.close()

    expect(
      readOpenClawSqliteNativeChatHistory(stateDir, 'agent:main:historical-sqlite-session', 10)
    ).toBeNull()
  })
})
