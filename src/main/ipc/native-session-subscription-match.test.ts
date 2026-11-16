import { describe, expect, it } from 'vitest'
import { nativeSessionSubscriptionMatchesEvent } from './native-session-subscription-match'

describe('nativeSessionSubscriptionMatchesEvent', () => {
  const seer = { agent: 'hermes' as const, sessionId: 'shared', agentInstanceId: 'seer' }

  it('keeps same-id Hermes events inside their owning profile', () => {
    expect(
      nativeSessionSubscriptionMatchesEvent(seer, {
        binding: { agent: 'hermes', sessionId: 'shared', agentInstanceId: 'seer' }
      })
    ).toBe(true)
    expect(
      nativeSessionSubscriptionMatchesEvent(seer, {
        binding: { agent: 'hermes', sessionId: 'shared', agentInstanceId: 'trader' }
      })
    ).toBe(false)
    expect(
      nativeSessionSubscriptionMatchesEvent(seer, {
        binding: { agent: 'hermes', sessionId: 'shared' }
      })
    ).toBe(false)
  })

  it('preserves profile-less matching for other providers', () => {
    expect(
      nativeSessionSubscriptionMatchesEvent(
        { agent: 'codex', sessionId: 'thread-1', agentInstanceId: null },
        { binding: { agent: 'codex', sessionId: 'thread-1' } }
      )
    ).toBe(true)
  })

  it('routes an OpenClaw event only by the exact durable session key', () => {
    expect(
      nativeSessionSubscriptionMatchesEvent(
        { agent: 'openclaw', sessionId: 'agent:main:durable-conversation' },
        {
          binding: {
            agent: 'openclaw',
            sessionId: 'agent:main:durable-conversation'
          }
        }
      )
    ).toBe(true)
    expect(
      nativeSessionSubscriptionMatchesEvent(
        { agent: 'openclaw', sessionId: 'agent:main:durable-conversation' },
        {
          binding: {
            agent: 'openclaw',
            sessionId: 'agent:main:other-conversation'
          }
        }
      )
    ).toBe(false)
  })
})
