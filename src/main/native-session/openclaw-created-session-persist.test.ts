import { describe, expect, it, vi } from 'vitest'
import { persistOpenClawCreatedBinding } from './openclaw-created-session-persist'

describe('persistOpenClawCreatedBinding', () => {
  it('writes the Gateway key onto the managed Agent and flushes before returning', () => {
    const store = {
      updateManagedAgentInstance: vi.fn(() => ({
        providerSession: { id: 'agent:main:created-1' }
      })),
      flushOrThrow: vi.fn()
    }

    persistOpenClawCreatedBinding(store, {
      agent: 'openclaw',
      sessionId: 'agent:main:created-1',
      managedAgentId: 'managed-agent-1'
    })

    expect(store.updateManagedAgentInstance).toHaveBeenCalledWith('managed-agent-1', {
      providerSession: { key: 'session_id', id: 'agent:main:created-1' }
    })
    expect(store.flushOrThrow).toHaveBeenCalledOnce()
  })

  it('refuses persist when the managed Agent is missing or the key is disposable', () => {
    const store = {
      updateManagedAgentInstance: vi.fn(() => null),
      flushOrThrow: vi.fn()
    }
    expect(() =>
      persistOpenClawCreatedBinding(store, {
        agent: 'openclaw',
        sessionId: 'agent:main:created-1',
        managedAgentId: 'missing'
      })
    ).toThrow('managed agent not found')
    expect(store.flushOrThrow).not.toHaveBeenCalled()
    expect(() =>
      persistOpenClawCreatedBinding(store, {
        agent: 'openclaw',
        sessionId: 'acp-bridge:ephemeral',
        managedAgentId: 'managed-agent-1'
      })
    ).toThrow('durable Gateway session key')
  })

  it('refuses persist when no durable store is bound', () => {
    expect(() =>
      persistOpenClawCreatedBinding(null, {
        agent: 'openclaw',
        sessionId: 'agent:main:created-1',
        managedAgentId: 'managed-agent-1'
      })
    ).toThrow('durable session store')
  })

  it('surfaces a flush failure instead of returning an unpersisted Gateway key', () => {
    const store = {
      updateManagedAgentInstance: vi.fn(() => ({
        providerSession: { id: 'agent:main:created-1' }
      })),
      flushOrThrow: vi.fn(() => {
        throw new Error('disk full')
      })
    }
    expect(() =>
      persistOpenClawCreatedBinding(store, {
        agent: 'openclaw',
        sessionId: 'agent:main:created-1',
        managedAgentId: 'managed-agent-1'
      })
    ).toThrow('disk full')
  })
})
