import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { listAntigravityRuntimeSessions } from './session-runtime-antigravity'

// These cases cover the server store only; native conversations have their own test file.
const noCli = join(tmpdir(), 'agy-cli-missing')

describe('listAntigravityRuntimeSessions', () => {
  it('lists conversations from the server store, newest first, skipping incomplete ones', async () => {
    const home = mkdtempSync(join(tmpdir(), 'agy-acp-home-'))
    const conversations = join(home, 'conversations')
    mkdirSync(conversations)
    for (const [id, cwd, seconds] of [
      ['old-1', '/work/a', 1_000],
      ['new-2', '/work/b', 2_000]
    ] as const) {
      writeFileSync(join(conversations, `${id}.meta`), JSON.stringify({ cwd }))
      writeFileSync(join(conversations, `${id}.db`), '')
      utimesSync(join(conversations, `${id}.db`), seconds, seconds)
    }
    // A meta without its database is not a session the server can load.
    writeFileSync(join(conversations, 'orphan-3.meta'), JSON.stringify({ cwd: '/work/c' }))

    const sessions = await listAntigravityRuntimeSessions({}, home, noCli)
    expect(sessions.map((session) => [session.session_id, session.cwd])).toEqual([
      ['new-2', '/work/b'],
      ['old-1', '/work/a']
    ])
    expect(await listAntigravityRuntimeSessions({ limit: 1 }, home, noCli)).toHaveLength(1)
  })

  it('returns nothing before the server has run', async () => {
    expect(
      await listAntigravityRuntimeSessions({}, join(tmpdir(), 'agy-acp-missing'), noCli)
    ).toEqual([])
  })
})
