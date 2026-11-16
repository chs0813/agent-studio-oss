import { describe, expect, it } from 'vitest'
import { deriveNativeChatExecutionStatus } from './native-chat-execution-status'

const base = {
  sessionStatus: 'ready' as const,
  hookState: null,
  lifecycleState: null,
  now: 20_000,
  lastSignalAt: 19_000,
  stateStartedAt: 10_000
}

describe('deriveNativeChatExecutionStatus', () => {
  it('reports working and elapsed time while a provider is emitting deltas', () => {
    expect(
      deriveNativeChatExecutionStatus({
        ...base,
        sessionStatus: 'working',
        hookState: 'working',
        lifecycleState: 'working'
      })
    ).toEqual({
      phase: 'working',
      active: true,
      stale: false,
      elapsedMs: 10_000,
      lastSignalAgeMs: 1_000
    })
  })

  it('marks an active run stale only after the bounded signal timeout', () => {
    expect(
      deriveNativeChatExecutionStatus({
        ...base,
        sessionStatus: 'working',
        lastSignalAt: 1_000,
        now: 20_000
      }).stale
    ).toBe(true)
  })

  it('keeps waiting and blocked distinct from an active working phase', () => {
    expect(deriveNativeChatExecutionStatus({ ...base, hookState: 'waiting' }).phase).toBe('waiting')
    expect(deriveNativeChatExecutionStatus({ ...base, hookState: 'blocked' }).phase).toBe('blocked')
  })

  it('lets a provider terminal lifecycle close a stale hook state', () => {
    expect(
      deriveNativeChatExecutionStatus({
        sessionStatus: 'ready',
        hookState: 'working',
        lifecycleState: 'completed',
        now: 20_000,
        stateStartedAt: 1_000,
        lastSignalAt: 19_000
      }).phase
    ).toBe('completed')
  })

  it('uses provider lifecycle as the terminal completion authority', () => {
    expect(
      deriveNativeChatExecutionStatus({
        ...base,
        lifecycleState: 'completed'
      })
    ).toEqual({
      phase: 'completed',
      active: false,
      stale: false,
      elapsedMs: 10_000,
      lastSignalAgeMs: 1_000
    })
  })
})
