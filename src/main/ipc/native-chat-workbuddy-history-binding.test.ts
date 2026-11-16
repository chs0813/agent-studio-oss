import { describe, expect, it, vi } from 'vitest'
import { NATIVE_SESSION_CAPABILITY_PROFILES } from '../../shared/agent-studio/collaboration-kernel-types'
import type { NativeSessionAdapter } from '../../shared/native-session-adapter-types'
import { checkWorkBuddySessionBinding } from '../native-session/workbuddy-session-binding'
import { readNativeChatSession } from './native-chat-read-session'

function fixture() {
  const binding = {
    agent: 'workbuddy',
    sessionId: 'review-child',
    sourceSessionId: 'original-session',
    cwd: '/isolated/review',
    managedAgentId: 'existing-reviewer'
  } as const
  const readHistory = vi.fn(async (value) => {
    checkWorkBuddySessionBinding(value, { binding })
    return []
  })
  const adapter = {
    historySource: 'adapter' as const,
    capabilities: NATIVE_SESSION_CAPABILITY_PROFILES.workbuddyAcp,
    readHistory,
    resume: vi.fn(),
    send: vi.fn(),
    abort: vi.fn(),
    onEvent: vi.fn(() => () => undefined),
    close: vi.fn()
  } satisfies NativeSessionAdapter
  const scope = { hostKey: 'local' as const, binding }
  const queue = {
    list: vi.fn(() => ({
      ...scope,
      items: [
        {
          ...scope,
          id: 'queue-item',
          idempotencyKey: 'review-turn',
          sequence: 1,
          status: 'completed' as const,
          text: 'review',
          createdAt: '2026-10-15T00:00:00Z',
          updatedAt: '2026-10-15T00:01:00Z'
        }
      ]
    }))
  }
  return { binding, adapter, queue, adapters: new Map([['workbuddy', adapter]]) }
}

describe('WorkBuddy child history binding', () => {
  it('preserves full lineage supplied by the orchestration owner without a queue lookup', async () => {
    const { binding, adapter, adapters } = fixture()
    expect(await readNativeChatSession(binding, adapters)).toEqual({ messages: [] })
    expect(adapter.readHistory).toHaveBeenCalledWith(expect.objectContaining(binding), 300)
  })

  it('can reopen persisted child history for an older client that supplies only its session id', async () => {
    const { binding, adapter, queue, adapters } = fixture()
    const request = { agent: binding.agent, sessionId: binding.sessionId }
    expect(await readNativeChatSession(request, adapters, queue)).toEqual({ messages: [] })
    expect(adapter.readHistory).toHaveBeenCalledWith(expect.objectContaining(binding), 300)
  })

  it('restores persisted child lineage before replay without changing the original binding', async () => {
    const { binding, adapter, queue, adapters } = fixture()
    const { sourceSessionId: _source, ...request } = binding
    expect(await readNativeChatSession(request, adapters, queue)).toEqual({ messages: [] })
    expect(adapter.readHistory).toHaveBeenCalledWith(expect.objectContaining(binding), 300)
    expect(adapter.resume).not.toHaveBeenCalled()
    expect(adapter.send).not.toHaveBeenCalled()
  })

  it.each([
    { cwd: '/another/workspace' },
    { managedAgentId: 'another-agent' },
    { sourceSessionId: 'another-parent' }
  ])('refuses a conflicting requested identity %j before opening the provider', async (change) => {
    const { binding, adapter, queue, adapters } = fixture()
    expect(await readNativeChatSession({ ...binding, ...change }, adapters, queue)).toEqual({
      error: 'native_session_binding_conflict'
    })
    expect(adapter.readHistory).not.toHaveBeenCalled()
    expect(adapter.resume).not.toHaveBeenCalled()
  })
})
