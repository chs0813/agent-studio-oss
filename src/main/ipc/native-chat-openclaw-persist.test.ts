import { afterEach, describe, expect, it, vi } from 'vitest'

const { send, all } = vi.hoisted(() => ({ send: vi.fn(), all: vi.fn() }))
vi.mock('electron', () => ({
  webContents: { fromId: vi.fn(), getAllWebContents: all }
}))

import {
  bindOpenClawCreatedSessionStore,
  broadcastNativeSessionEvent,
  persistBoundOpenClawCreatedSession
} from './native-chat-session-adapters'

describe('OpenClaw native chat persist wiring', () => {
  afterEach(() => {
    bindOpenClawCreatedSessionStore(null)
  })

  it('fails closed until a durable Store is bound, then flushes the Gateway key', () => {
    bindOpenClawCreatedSessionStore(null)
    expect(() =>
      persistBoundOpenClawCreatedSession({
        agent: 'openclaw',
        sessionId: 'agent:main:created-1',
        managedAgentId: 'managed-agent-1'
      })
    ).toThrow('durable session store')

    const store = {
      updateManagedAgentInstance: vi.fn(() => ({
        providerSession: { id: 'agent:main:created-1' }
      })),
      flushOrThrow: vi.fn()
    }
    bindOpenClawCreatedSessionStore(store)

    persistBoundOpenClawCreatedSession({
      agent: 'openclaw',
      sessionId: 'agent:main:created-1',
      managedAgentId: 'managed-agent-1'
    })

    expect(store.updateManagedAgentInstance).toHaveBeenCalledWith('managed-agent-1', {
      providerSession: { key: 'session_id', id: 'agent:main:created-1' }
    })
    expect(store.flushOrThrow).toHaveBeenCalledOnce()
  })
})

it('delivers native controls changes to a window without a conversation subscription', () => {
  const binding = { agent: 'claude', sessionId: 'background-request' } as const
  all.mockReturnValue([{ isDestroyed: () => false, send }])
  broadcastNativeSessionEvent({ binding, controlsChanged: true, awaitingApproval: true }, new Map())
  expect(send).toHaveBeenCalledWith('nativeChat:controlsChanged', { binding })
})
