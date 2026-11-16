import { describe, expect, it, vi } from 'vitest'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import type { NativeSessionAdapter } from '../../shared/native-session-adapter-types'
import { NATIVE_SESSION_CAPABILITY_PROFILES } from '../../shared/agent-studio/collaboration-kernel-types'
import {
  ManagedCodexSessionLifecycle,
  type ManagedCodexSessionStore
} from './managed-codex-session-lifecycle'

function fixture(
  lifecycle: ManagedAgentInstance['providerSessionLifecycle'] = 'pending_first_turn'
) {
  const agent: ManagedAgentInstance = {
    id: 'codex-agent',
    system: 'codex',
    displayName: 'Codex Agent',
    workspaceId: 'global-floating-terminal',
    workspacePath: '/tmp/studio-test',
    createdAt: '2026-09-23T00:00:00Z',
    lastOpenedAt: null,
    tabId: 'tab-1',
    providerSession: { key: 'session_id', id: 'old-thread' },
    providerSessionLifecycle: lifecycle
  }
  const flushOrThrow = vi.fn()
  const store: ManagedCodexSessionStore = {
    getManagedAgentInstances: () => [agent],
    updateManagedAgentInstance: (_id, value) => {
      if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        throw new Error('invalid_update')
      }
      Object.assign(agent, value)
      return agent
    },
    flushOrThrow
  }
  const resume = vi.fn(async () => ({ runtimeSessionId: 'old-thread', messages: [] }))
  const createSession = vi.fn(async () => ({ runtimeSessionId: 'new-thread' }))
  const adapter: NativeSessionAdapter = {
    capabilities: NATIVE_SESSION_CAPABILITY_PROFILES.codexAppServer,
    resume,
    createSession,
    send: vi.fn(async () => ({ turnId: 'turn-1' })),
    abort: vi.fn(async () => {}),
    onEvent: () => () => {},
    close: vi.fn(async () => {})
  }
  const coordinator = new ManagedCodexSessionLifecycle()
  coordinator.bindStore(store)
  return { agent, adapter, coordinator, resume, createSession, flushOrThrow }
}

describe('ManagedCodexSessionLifecycle', () => {
  it.each([
    'no rollout found for thread id old-thread',
    'codex app-server thread/resume failed: no rollout found for thread id old-thread'
  ])('rebinds exactly once when a never-sent thread has no rollout: %s', async (message) => {
    const f = fixture()
    f.resume.mockRejectedValue(new Error(message))
    const [first, second] = await Promise.all([
      f.coordinator.prepare(f.agent.id, f.adapter),
      f.coordinator.prepare(f.agent.id, f.adapter)
    ])
    expect([first, second]).toEqual(['new-thread', 'new-thread'])
    expect(f.resume).toHaveBeenCalledTimes(1)
    expect(f.createSession).toHaveBeenCalledTimes(1)
    expect(f.agent.providerSession?.id).toBe('new-thread')
    expect(f.agent.providerSessionLifecycle).toBe('pending_first_turn')
    expect(f.flushOrThrow).toHaveBeenCalledTimes(1)
  })

  it('keeps an in-memory first-turn-pending thread when resume succeeds', async () => {
    const f = fixture()
    await expect(f.coordinator.prepare(f.agent.id, f.adapter)).resolves.toBe('old-thread')
    expect(f.createSession).not.toHaveBeenCalled()
  })

  it('does not replace a thread after first-turn dispatch became uncertain', async () => {
    const f = fixture('dispatching')
    f.resume.mockRejectedValue(new Error('no rollout found for thread id old-thread'))
    await expect(f.coordinator.prepare(f.agent.id, f.adapter)).rejects.toThrow(
      'managed_codex_first_turn_unconfirmed'
    )
    expect(f.createSession).not.toHaveBeenCalled()
    expect(f.agent.providerSession?.id).toBe('old-thread')
  })

  it.each([
    'temporary app-server failure',
    'codex app-server thread/resume failed: no rollout found for thread id another-thread'
  ])('does not treat an unrelated resume error as an empty thread: %s', async (message) => {
    const f = fixture()
    f.resume.mockRejectedValue(new Error(message))
    await expect(f.coordinator.prepare(f.agent.id, f.adapter)).rejects.toThrow(message)
    expect(f.createSession).not.toHaveBeenCalled()
  })

  it('migrates an old unmarked empty thread only after the provider proves no rollout', async () => {
    const f = fixture()
    delete f.agent.providerSessionLifecycle
    f.resume.mockRejectedValue(new Error('no rollout found for thread id old-thread'))
    await expect(f.coordinator.prepare(f.agent.id, f.adapter)).resolves.toBe('new-thread')
    expect(f.agent.providerSession?.id).toBe('new-thread')
    expect(f.agent.providerSessionLifecycle).toBe('pending_first_turn')
    expect(f.flushOrThrow).toHaveBeenCalledTimes(2)
  })

  it('preserves an old unmarked session with a transcript when resume is unavailable', async () => {
    const f = fixture()
    delete f.agent.providerSessionLifecycle
    f.agent.providerSession = {
      key: 'session_id',
      id: 'old-thread',
      transcriptPath: '/tmp/old-thread.jsonl'
    }
    f.resume.mockRejectedValue(new Error('no rollout found for thread id old-thread'))
    await expect(f.coordinator.prepare(f.agent.id, f.adapter)).rejects.toThrow(
      'managed_codex_legacy_history_unconfirmed'
    )
    expect(f.createSession).not.toHaveBeenCalled()
    expect(f.agent.providerSession?.id).toBe('old-thread')
  })

  it('does not remint an old unmarked durable provider thread', async () => {
    const f = fixture()
    delete f.agent.providerSessionLifecycle
    await expect(f.coordinator.prepare(f.agent.id, f.adapter)).resolves.toBe('old-thread')
    expect(f.createSession).not.toHaveBeenCalled()
  })

  it('records dispatch before the turn and preserves Room-owned sessions', () => {
    const f = fixture()
    f.coordinator.beforeTurnStart({
      agent: 'codex',
      sessionId: 'room-thread',
      managedAgentId: f.agent.id
    })
    expect(f.agent.providerSessionLifecycle).toBe('pending_first_turn')
    f.coordinator.beforeTurnStart({
      agent: 'codex',
      sessionId: 'old-thread',
      managedAgentId: f.agent.id
    })
    expect(f.agent.providerSessionLifecycle).toBe('dispatching')
    expect(f.flushOrThrow).toHaveBeenCalledTimes(1)
    f.coordinator.afterTurnAccepted({
      agent: 'codex',
      sessionId: 'old-thread',
      managedAgentId: f.agent.id
    })
    expect(f.agent.providerSessionLifecycle).toBe('durable')
    expect(f.flushOrThrow).toHaveBeenCalledTimes(2)
  })
})
