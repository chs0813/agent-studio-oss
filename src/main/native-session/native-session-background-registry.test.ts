import { describe, expect, it } from 'vitest'
import {
  listNativeSessionBackgroundWork,
  watchBackgroundWork
} from './native-session-background-registry'

describe('native-session background work registry', () => {
  it('keeps the first-seen time while work runs and drops an ended process', () => {
    const state = { working: true, ended: false }
    const binding = { agent: 'antigravity', sessionId: 'agy-registry', cwd: '/tmp' } as const
    watchBackgroundWork(
      { hasBackgroundWork: () => state.working, isQuarantined: () => state.ended },
      () => binding
    )
    const mine = (now: number) =>
      listNativeSessionBackgroundWork(() => now).filter(
        (entry) => entry.binding.sessionId === binding.sessionId
      )
    expect(mine(100)).toEqual([{ binding, since: 100 }])
    expect(mine(200)).toEqual([{ binding, since: 100 }])
    state.working = false
    expect(mine(300)).toEqual([])
    state.working = true
    expect(mine(400)).toEqual([{ binding, since: 400 }])
    state.ended = true
    expect(mine(500)).toEqual([])
    state.ended = false
    // A quarantined process is forgotten, never revived.
    expect(mine(600)).toEqual([])
  })
})
