import { mkdtempSync, rmSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import Database from '../sqlite/sync-database'
import { ANTIGRAVITY_RUN_STALE_MS, antigravityRunState } from './antigravity-run-state'
import { openCodeRunState } from './opencode-run-state'

let dir = ''
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'run-state-'))
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

function conversation(id: string, steps: [type: number, status: number][]): string {
  const path = join(dir, `${id}.db`)
  const db = new Database(path)
  db.exec('CREATE TABLE steps (idx integer PRIMARY KEY, step_type integer, status integer)')
  steps.forEach(([type, status], idx) =>
    db.prepare('INSERT INTO steps VALUES (?, ?, ?)').run(idx, type, status)
  )
  db.close()
  return path
}

// Step kinds as Antigravity records them: 14 user, 15 model reply, 101 wake, 132 tool, 17 error.
describe('antigravityRunState', () => {
  it('rests on a model reply, even with a background command still open', () => {
    conversation('a', [
      [14, 3],
      [15, 3],
      [132, 2],
      [15, 3]
    ])
    expect(antigravityRunState(dir, 'a')).toBe(false)
  })

  it('runs after a wake, a user message or a finished tool, while the record moves', () => {
    conversation('wake', [
      [14, 3],
      [15, 3],
      [132, 3],
      [15, 3],
      [101, 3]
    ])
    conversation('user', [
      [15, 3],
      [14, 3]
    ])
    conversation('tool', [
      [14, 3],
      [15, 3],
      [132, 3]
    ])
    for (const id of ['wake', 'user', 'tool']) {
      expect(antigravityRunState(dir, id)).toBe(true)
    }
  })

  it('runs while a foreground tool runs, however long', () => {
    const path = conversation('fg', [
      [14, 3],
      [15, 3],
      [132, 2]
    ])
    const old = (Date.now() - 2 * ANTIGRAVITY_RUN_STALE_MS) / 1000
    utimesSync(path, old, old)
    expect(antigravityRunState(dir, 'fg')).toBe(true)
  })

  it('treats a record that stopped moving as not running', () => {
    const path = conversation('err', [
      [14, 3],
      [15, 7],
      [17, 3]
    ])
    expect(antigravityRunState(dir, 'err')).toBe(true)
    const old = (Date.now() - 2 * ANTIGRAVITY_RUN_STALE_MS) / 1000
    utimesSync(path, old, old)
    expect(antigravityRunState(dir, 'err')).toBe(false)
  })

  it('cannot tell without a record or for an id that is not a file name', () => {
    expect(antigravityRunState(dir, 'missing')).toBeNull()
    conversation('empty', [])
    expect(antigravityRunState(dir, 'empty')).toBeNull()
    expect(antigravityRunState(dir, '../a')).toBeNull()
  })
})

describe('openCodeRunState', () => {
  function store(rows: [id: string, busy: number | null, idle: number | null][]): string {
    const path = join(dir, 'opencode.db')
    const db = new Database(path)
    db.exec('CREATE TABLE session_v2 (id text PRIMARY KEY, time_busy integer, time_idle integer)')
    for (const row of rows) {
      db.prepare('INSERT INTO session_v2 VALUES (?, ?, ?)').run(...row)
    }
    db.close()
    return path
  }

  it('runs between its busy and idle stamps', () => {
    const path = store([
      ['busy', 200, 100],
      ['idle', 100, 200],
      ['fresh', null, null]
    ])
    expect(openCodeRunState(path, 'busy')).toBe(true)
    expect(openCodeRunState(path, 'idle')).toBe(false)
    expect(openCodeRunState(path, 'fresh')).toBe(false)
    expect(openCodeRunState(path, 'other')).toBeNull()
  })

  it('cannot tell from an OpenCode that keeps no run times', () => {
    const path = join(dir, 'old.db')
    const db = new Database(path)
    db.exec('CREATE TABLE session (id text PRIMARY KEY)')
    db.close()
    expect(openCodeRunState(path, 'x')).toBeNull()
    expect(openCodeRunState(join(dir, 'none.db'), 'x')).toBeNull()
  })
})
