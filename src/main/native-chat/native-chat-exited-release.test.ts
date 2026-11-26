import { describe, expect, it, vi } from 'vitest'
import type { NativeSessionExecutionState } from '../../shared/native-session-adapter-types'
import type { NativeChatQueueScope } from '../../shared/native-chat-message-queue'
import type {
  NativeChatQueueExternalState,
  NativeChatQueueScopeState
} from './native-chat-message-queue-store'
import { releaseExitedNativeScope } from './native-chat-exited-release'

const scope: NativeChatQueueScope = {
  hostKey: 'local',
  binding: { agent: 'antigravity', sessionId: 's-1', cwd: '/work/root' }
}

function harness(
  state: NativeSessionExecutionState,
  stored: NativeChatQueueExternalState = 'unknown'
) {
  let current: NativeChatQueueScopeState = {
    scope,
    state: stored,
    updatedAt: '2026-11-19T01:02:59.000Z',
    turnId: 't-1'
  }
  const inspectExecutionState = vi.fn(async () => state)
  const putScopeState = vi.fn(
    (next: NativeChatQueueScope, value: NativeChatQueueExternalState, at: string) => {
      current = { scope: next, state: value, updatedAt: at, turnId: 't-1' }
    }
  )
  const deps = {
    store: { getScopeState: () => current, putScopeState },
    adapters: new Map([['antigravity', { inspectExecutionState }]]),
    now: () => new Date('2026-11-19T01:40:00.000Z'),
    isClosed: () => false
  }
  return { deps, inspectExecutionState, putScopeState, read: () => current }
}

describe('releaseExitedNativeScope', () => {
  it('releases an unconfirmed session whose process is proven gone', async () => {
    const { deps, inspectExecutionState, read } = harness('exited')
    await expect(releaseExitedNativeScope(scope, deps)).resolves.toBe(true)
    expect(inspectExecutionState).toHaveBeenCalledWith(scope.binding, 't-1')
    expect(read().state).toBe('idle')
  })

  it.each(['live', 'unverifiable'] as const)(
    'keeps the pause when the process is %s',
    async (s) => {
      const { deps, putScopeState } = harness(s)
      await expect(releaseExitedNativeScope(scope, deps)).resolves.toBe(false)
      expect(putScopeState).not.toHaveBeenCalled()
    }
  )

  it('leaves a working session alone', async () => {
    const { deps, inspectExecutionState } = harness('exited', 'working')
    await expect(releaseExitedNativeScope(scope, deps)).resolves.toBe(false)
    expect(inspectExecutionState).not.toHaveBeenCalled()
  })
})
