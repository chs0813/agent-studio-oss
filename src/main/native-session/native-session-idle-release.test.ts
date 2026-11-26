import { describe, expect, it, vi } from 'vitest'
import {
  ANY_NATIVE_SESSION,
  NativeSessionActivity,
  idleReleaser,
  releaseIdleBridges
} from './native-session-idle-release'
import { NativeSessionAdapterRegistry } from './native-session-adapter-registry'
import type {
  NativeSessionAdapter,
  NativeSessionEvent
} from '../../shared/native-session-adapter-types'

type FakeBridge = {
  close: ReturnType<typeof vi.fn<() => Promise<void>>>
  isBusy: () => boolean
  hasBackgroundWork?: () => boolean
}

function bridge(overrides: Partial<FakeBridge> = {}): FakeBridge {
  return { close: vi.fn<() => Promise<void>>(async () => {}), isBusy: () => false, ...overrides }
}

const idle = () => true

describe('NativeSessionActivity', () => {
  it('counts the idle window from the last activity, and a new session starts waiting now', () => {
    let now = 0
    const activity = new NativeSessionActivity(() => now)
    expect(activity.isIdle('a', 10)).toBe(false)
    now = 10
    activity.touch('b')
    expect(activity.isIdle('a', 10)).toBe(true)
    expect(activity.isIdle('b', 10)).toBe(false)
    expect(activity.isIdle(ANY_NATIVE_SESSION, 10)).toBe(false)
    now = 20
    expect(activity.isIdle('b', 10)).toBe(true)
    expect(activity.isIdle(ANY_NATIVE_SESSION, 10)).toBe(true)
    // A stopped session waits a full window again before it can be stopped a second time.
    expect(activity.isIdle('b', 10)).toBe(false)
  })
})

describe('releaseIdleBridges', () => {
  it('stops only idle sessions and forgets them', async () => {
    const stale = bridge()
    const fresh = bridge()
    const bridges = new Map([
      ['stale', stale],
      ['fresh', fresh]
    ])
    await expect(releaseIdleBridges((id) => id === 'stale', bridges)).resolves.toBe(1)
    expect(stale.close).toHaveBeenCalledOnce()
    expect(fresh.close).not.toHaveBeenCalled()
    expect([...bridges.keys()]).toEqual(['fresh'])
  })

  it('never stops a busy, background, held, changing or opening session', async () => {
    const values = {
      busy: bridge({ isBusy: () => true }),
      background: bridge({ hasBackgroundWork: () => true }),
      writing: bridge(),
      changing: bridge(),
      opening: bridge()
    }
    const bridges = new Map(Object.entries(values))
    const opening = new Map([['opening', Promise.resolve(values.opening)]])
    const release = idleReleaser(bridges, opening, new Set(['writing']), {
      isChanging: (id: string) => id === 'changing'
    })
    await expect(release(idle)).resolves.toBe(0)
    for (const value of Object.values(values)) {
      expect(value.close).not.toHaveBeenCalled()
    }
  })

  it('parks the stop so a new use waits for the exit first', async () => {
    let exit!: () => void
    const stopping = bridge({
      close: vi.fn<() => Promise<void>>(() => new Promise<void>((r) => (exit = r)))
    })
    const bridges = new Map([['a', stopping]])
    const opening = new Map<string, Promise<FakeBridge>>()

    const released = releaseIdleBridges(idle, bridges, opening)
    const parked = opening.get('a')
    expect(parked).toBeDefined()
    expect(bridges.has('a')).toBe(true)
    exit()
    await expect(parked).resolves.toBe(stopping)
    await expect(released).resolves.toBe(1)
    expect(opening.has('a')).toBe(false)
    expect(bridges.has('a')).toBe(false)
  })

  it('keeps the entry when the exit is unproven', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const stuck = bridge({
      close: vi.fn<() => Promise<void>>(async () => {
        throw new Error('exit unproven')
      })
    })
    const bridges = new Map([['a', stuck]])
    const opening = new Map<string, Promise<FakeBridge>>()

    await releaseIdleBridges(idle, bridges, opening)
    expect(bridges.get('a')).toBe(stuck)
    expect(opening.has('a')).toBe(false)
    warn.mockRestore()
  })
})

describe('NativeSessionAdapterRegistry.releaseIdle', () => {
  it('asks each agent system with its own event activity', async () => {
    vi.useFakeTimers()
    try {
      let emit!: (event: NativeSessionEvent) => void
      const tested: string[] = []
      const adapter = {
        onEvent: (listener: (event: NativeSessionEvent) => void) => {
          emit = listener
          return () => {}
        },
        close: async () => {},
        releaseIdle: async (isIdle: (id: string) => boolean) =>
          ['a', 'b'].filter((id) => {
            tested.push(id)
            return isIdle(id)
          }).length
      } as unknown as NativeSessionAdapter
      const registry = new NativeSessionAdapterRegistry([['grok', adapter]])

      await expect(registry.releaseIdle(1_000)).resolves.toBe(0)
      vi.advanceTimersByTime(1_000)
      emit({ binding: { agent: 'grok', sessionId: 'b' } })
      await expect(registry.releaseIdle(1_000)).resolves.toBe(1)
      expect(tested).toEqual(['a', 'b', 'a', 'b'])
      await registry.close()
      await expect(registry.releaseIdle(1_000)).resolves.toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })
})
