import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import Database from '../sqlite/sync-database'
const state = vi.hoisted((): { paths: string[] } => ({ paths: [] }))
vi.mock('./opencode-database-discovery', () => ({
  listOpenCodeDatabases: async () => state.paths,
  compareOpenCodeClaimPriority: (a: string, b: string) => a.localeCompare(b)
}))
import { readOpenCodeMeasurements } from './session-usage-measurements'
it('reads per-message numbers through the existing OpenCode owner without modifying the source DB', async () => {
  const root = await mkdtemp(join(tmpdir(), 'opencode-measurement-'))
  const path = join(root, 'opencode.db')
  try {
    const db = new Database(path)
    db.exec(
      'CREATE TABLE session (id TEXT, directory TEXT, title TEXT, model TEXT); CREATE TABLE message (id TEXT, session_id TEXT, time_created INTEGER, time_updated INTEGER, data TEXT)'
    )
    db.prepare('INSERT INTO session VALUES (?, ?, ?, ?)').run(
      's',
      '/private',
      'private title',
      null
    )
    for (const [id, timestamp] of [
      ['a', 1794096000000],
      ['b', 1794099660000]
    ] as const) {
      db.prepare('INSERT INTO message VALUES (?, ?, ?, ?, ?)').run(
        id,
        's',
        timestamp,
        timestamp,
        JSON.stringify({
          role: 'assistant',
          content: 'private body',
          tokens: { input: 100, output: 10, cache: { read: 60, write: 21000 } }
        })
      )
    }
    db.close()
    state.paths = [path, path]
    const before = await readFile(path)
    const parse = vi.spyOn(JSON, 'parse')
    let result
    try {
      result = await readOpenCodeMeasurements(['s'])
      expect(parse.mock.calls.every(([source]) => !source.includes('private body'))).toBe(true)
    } finally {
      parse.mockRestore()
    }
    expect(result.failed).toBe(false)
    expect(result.sessions.get('s')).toMatchObject([
      { cacheRead: 60, cacheWrite: 21000, cacheMiss: 'other' },
      { cacheMiss: 'idle' }
    ])
    expect(result.sessions.get('s')).toHaveLength(2)
    expect(JSON.stringify([...result.sessions])).not.toContain('private')
    expect(await readFile(path)).toEqual(before)
  } finally {
    state.paths = []
    await rm(root, { recursive: true, force: true })
  }
})
