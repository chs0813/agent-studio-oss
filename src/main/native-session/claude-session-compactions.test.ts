import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import {
  CLAUDE_IDLE_COMPACT_AFTER_MS,
  ClaudeSessionCompactions,
  claudeStudioCompactThreshold
} from './claude-session-compactions'
import { ClaudeIdleCompactionStore } from './claude-idle-compaction-store'

const MIN = 60_000
const now = Date.parse('2026-11-09T12:00:00Z')
const binding: NativeSessionBinding = { agent: 'claude', sessionId: 's1', cwd: '/w' }

function compactions(
  minutesIdle: number,
  tokens: number,
  run = vi.fn(async () => true),
  switchedMinutesAgo: number | null = null
) {
  const size = vi.fn(async () => ({ tokens, lastWriteAt: now - minutesIdle * MIN }))
  const c = new ClaudeSessionCompactions({
    resolvers: () => ({ resolveCompactWindow: () => 200_000 }),
    size,
    run,
    now: () => now,
    accountSwitchedAt: () => (switchedMinutesAgo === null ? null : now - switchedMinutesAgo * MIN)
  })
  vi.spyOn(c, 'threshold').mockReturnValue(120_000)
  return { c, run, size }
}

describe('Studio Claude compaction threshold', () => {
  it('is 60% of the window the session compacts at', () => {
    expect(claudeStudioCompactThreshold({ CLAUDE_CODE_AUTO_COMPACT_WINDOW: '200000' })).toBe(
      120_000
    )
    expect(claudeStudioCompactThreshold({})).toBe(96_000)
  })
})

describe('compaction before a turn', () => {
  it('compacts a large session whose cache has expired', async () => {
    const { c, run } = compactions(70, 150_000)
    const onCompact = vi.fn()
    await c.beforeTurn(binding, 'hello', onCompact)
    expect(run).toHaveBeenCalledTimes(1)
    expect(onCompact).toHaveBeenCalledTimes(1)
  })

  it('compacts a large session first when Studio moved Claude to another account since', async () => {
    const { c, run } = compactions(5, 150_000, undefined, 2)
    await c.beforeTurn(binding, 'hello')
    expect(run).toHaveBeenCalledTimes(1)
  })

  it('keeps a session written after the account switch as it is', async () => {
    const { c, run } = compactions(2, 150_000, undefined, 5)
    await c.beforeTurn(binding, 'hello')
    expect(run).not.toHaveBeenCalled()
  })

  it('does not report a compaction it skips', async () => {
    const { c } = compactions(20, 150_000)
    const onCompact = vi.fn()
    await c.beforeTurn(binding, 'hello', onCompact)
    expect(onCompact).not.toHaveBeenCalled()
  })

  it.each([
    ['cache still warm', 20, 150_000, 'hello'],
    ['session small', 70, 100_000, 'hello'],
    ['turn is itself a compaction', 70, 150_000, '/compact']
  ])('runs the turn as is when %s', async (_name, minutes, tokens, text) => {
    const { c, run } = compactions(minutes, tokens)
    await c.beforeTurn(binding, text)
    expect(run).not.toHaveBeenCalled()
  })

  it('never blocks the turn when the compaction fails', async () => {
    const { c } = compactions(
      70,
      150_000,
      vi.fn(async (): Promise<boolean> => {
        throw new Error('x')
      })
    )
    await expect(c.beforeTurn(binding, 'hello')).resolves.toBeUndefined()
    expect(c.isRunning('s1')).toBe(false)
  })
})

describe('a running compaction', () => {
  it('shares one running compaction and lets a turn wait for it', async () => {
    let finish: (value: boolean) => void = () => {}
    const run = vi.fn(() => new Promise<boolean>((resolve) => (finish = resolve)))
    const { c } = compactions(35, 150_000, run)
    const first = c.compact(binding)
    const second = c.compact(binding)
    expect(c.isRunning('s1')).toBe(true)
    expect(c.pending('s1')).toBe(first)
    await vi.waitFor(() => expect(run).toHaveBeenCalled())
    finish(true)
    expect(await first).toBe(true)
    expect(await second).toBe(true)
    expect(c.isRunning('s1')).toBe(false)
    expect(run).toHaveBeenCalledTimes(1)
  })
})

describe('compaction of an idle session', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  async function fire(c: ClaudeSessionCompactions, busy = () => false): Promise<void> {
    c.scheduleIdle(binding, busy)
    await vi.advanceTimersByTimeAsync(CLAUDE_IDLE_COMPACT_AFTER_MS)
  }

  it('compacts a large idle session while its cache is still warm', async () => {
    const { c, run } = compactions(51, 150_000)
    await fire(c)
    expect(run).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['session small', 51, 100_000, false],
    ['a turn holds the session', 51, 150_000, true],
    ['cache already expired', 60, 150_000, false]
  ])('leaves the session when %s', async (_name, minutes, tokens, busy) => {
    const { c, run } = compactions(minutes, tokens)
    await fire(c, () => busy)
    expect(run).not.toHaveBeenCalled()
  })

  it('leaves the session when an account switch has already lost its cache', async () => {
    const { c, run } = compactions(51, 150_000, undefined, 10)
    await fire(c)
    expect(run).not.toHaveBeenCalled()
  })

  it('waits again when the session was written after the timer was set', async () => {
    const { c, run } = compactions(30, 150_000)
    await fire(c)
    expect(run).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(1)
    c.cancelIdle('s1')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('restarts the wait after each turn', async () => {
    const { c, run } = compactions(51, 150_000)
    c.scheduleIdle(binding, () => false)
    await vi.advanceTimersByTimeAsync(CLAUDE_IDLE_COMPACT_AFTER_MS - MIN)
    c.scheduleIdle(binding, () => false)
    await vi.advanceTimersByTimeAsync(2 * MIN)
    expect(run).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(1)
  })
})

describe('idle compactions across a Studio restart', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  function withStore(minutesIdle: number, file: string) {
    const run = vi.fn(async () => true)
    const c = new ClaudeSessionCompactions({
      resolvers: () => ({ resolveCompactWindow: () => 200_000 }),
      size: async () => ({ tokens: 150_000, lastWriteAt: now - minutesIdle * MIN }),
      run,
      now: () => now,
      accountSwitchedAt: () => null,
      store: new ClaudeIdleCompactionStore(() => file)
    })
    vi.spyOn(c, 'threshold').mockReturnValue(120_000)
    return { c, run }
  }

  it('re-arms a pending wait in the next process and clears it once done', async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'idle-compact-')), 'pending.json')
    const before = withStore(1, file)
    before.c.scheduleIdle({ ...binding, transcriptPath: '/t/s1.jsonl' }, () => false)
    expect(new ClaudeIdleCompactionStore(() => file).load()).toEqual([
      expect.objectContaining({ sessionId: 's1', cwd: '/w', transcriptPath: '/t/s1.jsonl' })
    ])
    before.c.cancelIdle('s1')
    before.c.scheduleIdle(binding, () => false)

    const after = withStore(51, file)
    after.c.restoreIdle(() => false, 0)
    await vi.advanceTimersByTimeAsync(10)
    expect(after.run).toHaveBeenCalledTimes(1)
    expect(new ClaudeIdleCompactionStore(() => file).load()).toEqual([])
  })

  it('drops a restored wait whose cache has expired, and one a turn holds', async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'idle-compact-')), 'pending.json')
    withStore(1, file).c.scheduleIdle(binding, () => false)
    const expired = withStore(60, file)
    expired.c.restoreIdle(() => false, 0)
    await vi.advanceTimersByTimeAsync(10)
    expect(expired.run).not.toHaveBeenCalled()
    expect(new ClaudeIdleCompactionStore(() => file).load()).toEqual([])

    withStore(1, file).c.scheduleIdle(binding, () => false)
    const busy = withStore(51, file)
    busy.c.restoreIdle(() => true, 0)
    await vi.advanceTimersByTimeAsync(10)
    expect(busy.run).not.toHaveBeenCalled()
  })

  it('reads a missing or damaged file as nothing pending', () => {
    const dir = mkdtempSync(join(tmpdir(), 'idle-compact-'))
    expect(new ClaudeIdleCompactionStore(() => join(dir, 'none.json')).load()).toEqual([])
    writeFileSync(join(dir, 'bad.json'), '{"sessions":[{"agent":"codex"}]}')
    expect(new ClaudeIdleCompactionStore(() => join(dir, 'bad.json')).load()).toEqual([])
  })
})
