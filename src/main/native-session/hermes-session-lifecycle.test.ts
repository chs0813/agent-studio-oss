import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import Database from '../sqlite/sync-database'
import { readHermesSessionLifecycle } from './hermes-session-lifecycle'

const homes: string[] = []
afterEach(() => {
  for (const home of homes.splice(0)) {
    rmSync(home, { recursive: true, force: true })
  }
})

it('reads only the exact native identity and archive flag without changing its database', () => {
  const home = mkdtempSync(join(tmpdir(), 'studio-hermes-archive-state-'))
  homes.push(home)
  const path = join(home, 'state.db')
  const db = new Database(path)
  db.exec('CREATE TABLE sessions (id TEXT PRIMARY KEY, archived INTEGER NOT NULL)')
  db.prepare('INSERT INTO sessions VALUES (?, ?)').run('session_native', 0)
  expect(readHermesSessionLifecycle(home, 'session_native')).toEqual({
    sessionId: 'session_native',
    archived: false
  })
  expect(readHermesSessionLifecycle(home, 'missing')).toBeNull()
  db.prepare('UPDATE sessions SET archived = 1 WHERE id = ?').run('session_native')
  expect(readHermesSessionLifecycle(home, 'session_native')?.archived).toBe(true)
  expect(db.prepare('SELECT COUNT(*) AS count FROM sessions').get()).toEqual({ count: 1 })
  db.close()
})

it('does not claim support for an absent native archive schema', () => {
  const home = mkdtempSync(join(tmpdir(), 'studio-hermes-old-state-'))
  homes.push(home)
  const db = new Database(join(home, 'state.db'))
  db.exec('CREATE TABLE sessions (id TEXT PRIMARY KEY)')
  db.close()
  expect(readHermesSessionLifecycle(home, 'session_native')).toBeNull()
})
