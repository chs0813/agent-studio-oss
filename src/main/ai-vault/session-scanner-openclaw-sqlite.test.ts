import { mkdirSync, mkdtempSync, rmSync, writeFileSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { scanAiVaultSessions } from './session-scanner'
import { writeOpenClawScanStore } from './session-scanner-openclaw-sqlite-fixtures'

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true })
  }
})

describe('OpenClaw 2026.9.1 SQLite session scanner', () => {
  it('refreshes original lifecycle when only the agent store changes, retaining the replay path', async () => {
    const root = mkdtempSync(join(tmpdir(), 'openclaw-lifecycle-scan-'))
    roots.push(root)
    const stateDir = join(root, '.openclaw'),
      dbPath = join(stateDir, 'state', 'openclaw.sqlite')
    const key = 'agent:main:historical-sqlite-session'
    writeOpenClawScanStore(dbPath)
    const agentDir = join(stateDir, 'agents', 'main', 'agent')
    mkdirSync(agentDir, { recursive: true })
    const nativePath = join(agentDir, 'openclaw-agent.sqlite')
    const native = new DatabaseSync(nativePath)
    native.exec(
      'CREATE TABLE session_nodes(session_key TEXT,current_session_id TEXT,entry_valid INTEGER,archived_at INTEGER)'
    )
    native.prepare('INSERT INTO session_nodes VALUES(?,?,1,NULL)').run(key, 'original-native-uuid')
    const options = {
      agents: ['openclaw' as const],
      openclawStateDir: stateDir,
      openclawDbPaths: [dbPath],
      limit: 10,
      platform: 'darwin' as const
    }
    const first = await scanAiVaultSessions(options)
    expect(first.sessions[0]).toMatchObject({
      sessionId: key,
      filePath: dbPath,
      providerArchived: false
    })
    expect(first.sessions[0]?.providerArchiveAvailable).toBeUndefined()
    native.prepare('UPDATE session_nodes SET archived_at=1234 WHERE session_key=?').run(key)
    native.close()
    utimesSync(nativePath, new Date(), new Date(Date.now() + 1000))
    const second = await scanAiVaultSessions(options)
    expect(second.sessions[0]).toMatchObject({
      sessionId: key,
      filePath: dbPath,
      providerArchived: true
    })
    expect(second.sessions[0]?.messageCount).toBe(first.sessions[0]?.messageCount)
  })

  it('discovers active per-agent transcript history when ACP replay is empty', async () => {
    const root = mkdtempSync(join(tmpdir(), 'orca-openclaw-native-scan-'))
    roots.push(root)
    const stateDir = join(root, '.openclaw')
    const dbPath = join(stateDir, 'state', 'openclaw.sqlite')
    const sessionKey = 'agent:main:historical-sqlite-session'
    writeOpenClawScanStore(dbPath)
    const replay = new DatabaseSync(dbPath)
    replay.exec('DELETE FROM acp_replay_events')
    replay.close()
    const agentDir = join(stateDir, 'agents', 'main', 'agent')
    mkdirSync(agentDir, { recursive: true })
    const native = new DatabaseSync(join(agentDir, 'openclaw-agent.sqlite'))
    native.exec(`
      CREATE TABLE session_windows (session_id TEXT, session_key TEXT, updated_at INTEGER);
      CREATE TABLE transcript_events (session_id TEXT, seq INTEGER, event_json TEXT, created_at INTEGER);
      CREATE TABLE session_transcript_active_events (session_id TEXT, active_position INTEGER, event_seq INTEGER);
    `)
    native.prepare('INSERT INTO session_windows VALUES (?, ?, ?)').run('window-1', sessionKey, 10)
    for (const [index, message] of [
      { role: 'user', content: 'real question' },
      { role: 'assistant', content: [{ type: 'text', text: 'real answer' }] }
    ].entries()) {
      native
        .prepare('INSERT INTO transcript_events VALUES (?, ?, ?, ?)')
        .run('window-1', index, JSON.stringify({ type: 'message', message }), index + 1)
      native
        .prepare('INSERT INTO session_transcript_active_events VALUES (?, ?, ?)')
        .run('window-1', index, index)
    }
    native.close()

    const result = await scanAiVaultSessions({
      agents: ['openclaw'],
      openclawStateDir: stateDir,
      openclawDbPaths: [dbPath],
      limit: 10,
      limitPerAgent: 10,
      platform: 'darwin'
    })
    expect(result.issues).toEqual([])
    expect(result.sessions[0]).toMatchObject({ sessionId: sessionKey, messageCount: 2 })
    expect(result.sessions[0]?.previewMessages.map((message) => message.text)).toEqual([
      'real question',
      'real answer'
    ])
  })

  it('discovers current sessions from the root ACP replay ledger', async () => {
    const root = mkdtempSync(join(tmpdir(), 'orca-openclaw-replay-scan-'))
    roots.push(root)
    const stateDir = join(root, '.openclaw')
    const dbPath = join(stateDir, 'state', 'openclaw.sqlite')
    writeOpenClawScanStore(dbPath)

    const result = await scanAiVaultSessions({
      agents: ['openclaw'],
      openclawStateDir: stateDir,
      openclawDbPaths: [dbPath],
      limit: 10,
      limitPerAgent: 10,
      platform: 'darwin'
    })

    expect(result.issues).toEqual([])
    expect(result.sessions).toHaveLength(1)
    expect(result.sessions[0]).toMatchObject({
      agent: 'openclaw',
      sessionId: 'agent:main:historical-sqlite-session',
      title: 'SQLite history',
      cwd: '/repo/openclaw',
      model: null,
      messageCount: 2,
      totalTokens: 42,
      filePath: dbPath
    })
    expect(result.sessions[0]?.previewMessages).toEqual([
      expect.objectContaining({ role: 'user', text: '历史问题' }),
      expect.objectContaining({ role: 'assistant', text: '历史回复' })
    ])
    expect(result.sessions[0]?.resumeCommand).toContain('agent:main:historical-sqlite-session')
  })

  it('does not discover a legacy sessions.json store without the ACP replay ledger', async () => {
    const root = mkdtempSync(join(tmpdir(), 'orca-openclaw-legacy-scan-'))
    roots.push(root)
    const stateDir = join(root, '.openclaw')
    mkdirSync(join(stateDir, 'agents', 'main', 'sessions'), { recursive: true })
    writeFileSync(
      join(stateDir, 'agents', 'main', 'sessions', 'sessions.json'),
      JSON.stringify({ sessions: [{ id: 'legacy-only' }] })
    )

    const result = await scanAiVaultSessions({
      agents: ['openclaw'],
      openclawStateDir: stateDir,
      limit: 10,
      limitPerAgent: 10,
      platform: 'darwin'
    })

    expect(result.sessions).toEqual([])
  })

  it('excludes an unrelated SQLite database from discovery', async () => {
    const root = mkdtempSync(join(tmpdir(), 'orca-openclaw-invalid-scan-'))
    roots.push(root)
    const stateDir = join(root, '.openclaw')
    const dbPath = join(stateDir, 'state', 'openclaw.sqlite')
    mkdirSync(join(stateDir, 'state'), { recursive: true })
    const db = new DatabaseSync(dbPath)
    db.exec('CREATE TABLE unrelated (id TEXT PRIMARY KEY)')
    db.close()

    const result = await scanAiVaultSessions({
      agents: ['openclaw'],
      openclawStateDir: stateDir,
      openclawDbPaths: [dbPath],
      limit: 10,
      limitPerAgent: 10,
      platform: 'darwin'
    })

    expect(result.sessions).toEqual([])
  })
})
