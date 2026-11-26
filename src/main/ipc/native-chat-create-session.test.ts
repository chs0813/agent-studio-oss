import { afterEach, describe, expect, it, vi } from 'vitest'
import { NATIVE_SESSION_CAPABILITY_PROFILES } from '../../shared/agent-studio/collaboration-kernel-types'
import type { NativeSessionAdapter } from '../../shared/native-session-adapter-types'
import {
  clearNativeChatCreateInflightForTest,
  createNativeChatSession
} from './native-chat-create-session'
import { managedCodexSessionLifecycle } from '../native-session/managed-codex-session-lifecycle'
import {
  registerStudioSessionModelPolicy,
  StudioSessionModelPolicy
} from '../studio-staffing/studio-session-model-policy'

function fixture(sessionId?: string, lifecycle?: string, system = 'codex') {
  const agent = {
    id: `managed-${system}`,
    system,
    disabled: false,
    workspacePath: '/tmp/studio-test',
    ...(sessionId ? { providerSession: { key: 'session_id', id: sessionId } } : {}),
    ...(lifecycle ? { providerSessionLifecycle: lifecycle } : {})
  }
  const store = {
    getManagedAgentInstances: () => [agent],
    updateManagedAgentInstance: (_id: unknown, value: unknown) => {
      if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        throw new Error('invalid_update')
      }
      Object.assign(agent, value)
      return agent
    },
    flushOrThrow: vi.fn()
  }
  const resume = vi.fn(async () => ({ runtimeSessionId: sessionId ?? '', messages: [] }))
  const createSession = vi.fn(async () => ({ runtimeSessionId: 'created-thread' }))
  const adapter: NativeSessionAdapter = {
    capabilities: NATIVE_SESSION_CAPABILITY_PROFILES.codexAppServer,
    resume,
    createSession,
    send: vi.fn(async () => ({ turnId: 'turn-1' })),
    abort: vi.fn(async () => {}),
    onEvent: () => () => {},
    close: vi.fn(async () => {})
  }
  const adapters = new Map<string, NativeSessionAdapter>([[system, adapter]])
  const create = () =>
    createNativeChatSession(
      { agent: system, managedAgentId: agent.id, cwd: '/tmp/studio-test' },
      adapters,
      store
    )
  return { agent, store, resume, createSession, create, adapters, adapter }
}

describe('Codex managed session creation', () => {
  it.each(['claude', 'codex', 'grok', 'hermes'])(
    'applies the configured default through the original newly-created %s private session owner',
    async (system) => {
      const f = fixture(undefined, undefined, system)
      const set = vi.fn(async () => ({ options: [], commands: [], approvals: [] }))
      f.adapter.getSessionControls = async () => ({
        options: [
          {
            id: 'model',
            label: 'Model',
            kind: {
              type: 'select',
              currentValue: 'native',
              choices: [{ value: 'selected', label: 'Selected' }]
            },
            valueSource: 'reported',
            transport: 'agent-session',
            settable: true
          }
        ],
        commands: [],
        approvals: []
      })
      f.adapter.setSessionControl = set
      registerStudioSessionModelPolicy(
        f.adapter,
        new StudioSessionModelPolicy({
          modelFor: () => 'selected',
          localAgent: () => true,
          events: { latest: () => null, append: () => null }
        })
      )
      await expect(f.create()).resolves.toMatchObject({ ok: true })
      expect(set).toHaveBeenCalledWith(
        expect.objectContaining({ sessionId: 'created-thread', managedAgentId: f.agent.id }),
        'model',
        'selected'
      )
      expect(f.adapter.send).not.toHaveBeenCalled()
    }
  )
  it.each(['claude', 'codex', 'grok', 'hermes', 'openclaw', 'workbuddy'] as const)(
    'refuses a new %s session while the existing Agent is disabled',
    async (system) => {
      const f = fixture(undefined, undefined, system)
      f.agent.disabled = true
      await expect(f.create()).resolves.toEqual({ ok: false, error: 'managed_agent_disabled' })
      expect(f.createSession).not.toHaveBeenCalled()
      expect(f.resume).not.toHaveBeenCalled()
      expect(f.store.flushOrThrow).not.toHaveBeenCalled()
      expect(f.agent.providerSession).toBeUndefined()
    }
  )

  it('allows creation after the same Agent is re-enabled', async () => {
    const f = fixture()
    f.agent.disabled = true
    await expect(f.create()).resolves.toMatchObject({ error: 'managed_agent_disabled' })
    f.agent.disabled = false
    await expect(f.create()).resolves.toMatchObject({ ok: true, sessionId: 'created-thread' })
    expect(f.createSession).toHaveBeenCalledOnce()
    expect(f.agent.id).toBe('managed-codex')
  })

  it('keeps a disabled pending Codex identity readable without replacing an empty thread', async () => {
    const f = fixture('original-thread', 'pending_first_turn')
    f.agent.disabled = true
    f.resume.mockRejectedValue(new Error('no rollout found for thread id original-thread'))
    await expect(f.create()).resolves.toMatchObject({ ok: true, sessionId: 'original-thread' })
    expect(f.resume).not.toHaveBeenCalled()
    expect(f.createSession).not.toHaveBeenCalled()
    expect(f.store.flushOrThrow).not.toHaveBeenCalled()
    expect(f.agent.providerSession?.id).toBe('original-thread')
  })

  it('keeps original WorkBuddy registration available while disabled without creating a session', async () => {
    const f = fixture('original-sdk-thread', undefined, 'workbuddy')
    f.agent.disabled = true
    const register = vi.fn(async () => {})
    f.adapter.ensureCreatedSession = register
    await expect(f.create()).resolves.toMatchObject({ ok: true, sessionId: 'original-sdk-thread' })
    expect(register).toHaveBeenCalledOnce()
    expect(f.createSession).not.toHaveBeenCalled()
  })

  it('persists the SDK identity before original desktop registration and retries that same ID', async () => {
    const f = fixture(undefined, undefined, 'workbuddy')
    const register = vi.fn(async () => {
      expect(f.agent.providerSession?.id).toBe('created-thread')
      expect(f.store.flushOrThrow).toHaveBeenCalledOnce()
    })
    register.mockRejectedValueOnce(new Error('workbuddy_original_registration_failed'))
    Object.assign(f.adapter, { ensureCreatedSession: register })
    await expect(f.create()).resolves.toMatchObject({
      ok: false,
      error: 'workbuddy_original_registration_failed'
    })
    expect(f.agent.providerSession?.id).toBe('created-thread')
    await expect(f.create()).resolves.toMatchObject({ ok: true, sessionId: 'created-thread' })
    expect(f.createSession).toHaveBeenCalledOnce()
    expect(register).toHaveBeenCalledTimes(2)
    expect(register).toHaveBeenLastCalledWith(
      expect.objectContaining({
        agent: 'workbuddy',
        sessionId: 'created-thread',
        cwd: '/tmp/studio-test'
      })
    )
  })

  it('finalizes an already persisted SDK identity without minting another thread', async () => {
    const f = fixture('original-sdk-thread', undefined, 'workbuddy')
    const register = vi.fn(async () => {})
    Object.assign(f.adapter, { ensureCreatedSession: register })
    await expect(f.create()).resolves.toMatchObject({ ok: true, sessionId: 'original-sdk-thread' })
    expect(f.createSession).not.toHaveBeenCalled()
    expect(register).toHaveBeenCalledWith(
      expect.objectContaining({ agent: 'workbuddy', sessionId: 'original-sdk-thread' })
    )
  })

  it.each(['agent-gateway-auto', 'grok-4.6', undefined])(
    'creates a Grok session on its native model, ignoring a stored Studio model %s',
    async (launchModel) => {
      const f = fixture(undefined, undefined, 'grok')
      Object.assign(f.agent, { launchModel })
      await expect(
        createNativeChatSession(
          {
            agent: 'grok',
            managedAgentId: f.agent.id,
            cwd: '/tmp/studio-test',
            model: 'forged-model'
          },
          f.adapters,
          f.store
        )
      ).resolves.toMatchObject({ ok: true })
      expect(f.createSession).toHaveBeenCalledWith(
        expect.not.objectContaining({ model: expect.anything() })
      )
    }
  )

  it('rejects a mismatched system before creating a native session', async () => {
    const f = fixture(undefined, undefined, 'grok')
    f.agent.system = 'claude'
    await expect(f.create()).resolves.toMatchObject({
      ok: false,
      error: expect.stringContaining('system mismatch')
    })
    expect(f.createSession).not.toHaveBeenCalled()
  })

  afterEach(() => {
    managedCodexSessionLifecycle.bindStore(null)
    clearNativeChatCreateInflightForTest()
  })

  it('persists pending-first-turn state with the newly created provider id', async () => {
    const f = fixture()
    await expect(f.create()).resolves.toMatchObject({ ok: true, sessionId: 'created-thread' })
    expect(f.agent.providerSessionLifecycle).toBe('pending_first_turn')
    expect(f.store.flushOrThrow).toHaveBeenCalledOnce()
  })

  it('persists the provider-created Hermes profile locator with its durable id', async () => {
    const f = fixture(undefined, undefined, 'hermes')
    const transcriptPath = '/tmp/hermes/profiles/muse/sessions/stored-created.json'
    f.adapter.createSession = vi.fn(async () => ({
      runtimeSessionId: 'runtime-created',
      providerSessionId: 'stored-created',
      transcriptPath
    }))
    await expect(f.create()).resolves.toMatchObject({
      ok: true,
      sessionId: 'stored-created',
      providerSession: { transcriptPath }
    })
    expect(f.store.flushOrThrow).toHaveBeenCalledOnce()
    expect(f.resume).not.toHaveBeenCalled()
  })

  it('replaces only a known empty pending thread after a missing-rollout response', async () => {
    const f = fixture('empty-thread', 'pending_first_turn')
    f.resume.mockRejectedValue(new Error('no rollout found for thread id empty-thread'))
    await expect(f.create()).resolves.toMatchObject({ ok: true, sessionId: 'created-thread' })
    expect(f.agent.providerSession?.id).toBe('created-thread')
    expect(f.agent.providerSessionLifecycle).toBe('pending_first_turn')
    expect(f.createSession).toHaveBeenCalledOnce()
  })

  it('does not silently replace a thread whose first dispatch is uncertain', async () => {
    const f = fixture('uncertain-thread', 'dispatching')
    f.resume.mockRejectedValue(new Error('no rollout found for thread id uncertain-thread'))
    await expect(f.create()).resolves.toEqual({
      ok: false,
      error: 'managed_codex_first_turn_unconfirmed'
    })
    expect(f.createSession).not.toHaveBeenCalled()
    expect(f.agent.providerSession?.id).toBe('uncertain-thread')
  })

  it('preserves a legacy session when its provider thread is resumable', async () => {
    const f = fixture('legacy-thread')
    await expect(f.create()).resolves.toMatchObject({ ok: true, sessionId: 'legacy-thread' })
    expect(f.resume).toHaveBeenCalledOnce()
    expect(f.createSession).not.toHaveBeenCalled()
  })

  it('recovers a legacy empty thread after a missing-rollout response', async () => {
    const f = fixture('legacy-thread')
    f.resume.mockRejectedValue(new Error('no rollout found for thread id legacy-thread'))
    await expect(f.create()).resolves.toMatchObject({ ok: true, sessionId: 'created-thread' })
    expect(f.agent.providerSession?.id).toBe('created-thread')
    expect(f.agent.providerSessionLifecycle).toBe('pending_first_turn')
  })
})

describe('lost native session replacement', () => {
  it('mints and binds a new Claude session when the bound transcript is gone', async () => {
    const f = fixture('vanished-session', undefined, 'claude')
    f.adapter.isSessionLost = vi.fn(async () => true)
    await expect(f.create()).resolves.toMatchObject({ ok: true, sessionId: 'created-thread' })
    expect(f.adapter.isSessionLost).toHaveBeenCalledWith(
      expect.objectContaining({ agent: 'claude', sessionId: 'vanished-session' })
    )
    expect(f.agent.providerSession).toMatchObject({ id: 'created-thread' })
  })

  it('keeps a session whose record still exists', async () => {
    const f = fixture('live-session', undefined, 'claude')
    f.adapter.isSessionLost = vi.fn(async () => false)
    await expect(f.create()).resolves.toMatchObject({ ok: true, sessionId: 'live-session' })
    expect(f.createSession).not.toHaveBeenCalled()
  })

  it('starts a new conversation on renew even when the bound one is usable', async () => {
    const f = fixture('live-session', undefined, 'claude')
    f.adapter.isSessionLost = vi.fn(async () => false)
    await expect(
      createNativeChatSession(
        { agent: 'claude', managedAgentId: f.agent.id, cwd: '/tmp/studio-test', renew: true },
        f.adapters,
        f.store
      )
    ).resolves.toMatchObject({ ok: true, sessionId: 'created-thread' })
    expect(f.agent.providerSession).toMatchObject({ id: 'created-thread' })
  })

  it('gives a Codex Agent its own thread when another app writes the bound one', async () => {
    const f = fixture('desktop-thread', 'durable', 'codex')
    f.adapter.isSessionHeldElsewhere = vi.fn(async () => true)
    await expect(f.create()).resolves.toMatchObject({ ok: true, sessionId: 'created-thread' })
    expect(f.agent.providerSession).toMatchObject({ id: 'created-thread' })
  })

  it('keeps a Codex thread no other app is writing', async () => {
    const f = fixture('own-thread', 'durable', 'codex')
    f.adapter.isSessionHeldElsewhere = vi.fn(async () => false)
    await expect(f.create()).resolves.toMatchObject({ ok: true, sessionId: 'own-thread' })
    expect(f.createSession).not.toHaveBeenCalled()
  })

  it('never replaces the session of a disabled Agent', async () => {
    const f = fixture('vanished-session', undefined, 'claude')
    f.agent.disabled = true
    f.adapter.isSessionLost = vi.fn(async () => true)
    await f.create()
    expect(f.adapter.isSessionLost).not.toHaveBeenCalled()
    expect(f.agent.providerSession).toMatchObject({ id: 'vanished-session' })
  })
  it('reports an unavailable OpenCode native adapter without replacing its private session', async () => {
    const f = fixture('private-opencode', undefined, 'opencode')
    f.adapters.delete('opencode')
    await expect(f.create()).resolves.toEqual({
      ok: false,
      error: 'Native chat create is not implemented for opencode'
    })
    expect(f.agent.providerSession?.id).toBe('private-opencode')
    expect(f.createSession).not.toHaveBeenCalled()
    expect(f.store.flushOrThrow).not.toHaveBeenCalled()
  })
})

it.each(['live', 'unverifiable', 'exited'] as const)(
  'renews the primary model only with %s execution evidence',
  async (state) => {
    const f = fixture('old-primary', undefined, 'grok')
    f.adapter.inspectExecutionState = vi.fn(async () => state)
    const result = await createNativeChatSession(
      { agent: 'grok', managedAgentId: f.agent.id, cwd: '/tmp/studio-test', model: 'grok-4.7' },
      f.adapters,
      f.store,
      { model: 'grok-4.7', replaceSessionId: 'old-primary' }
    )
    expect(result.ok).toBe(true)
    expect(f.agent.providerSession?.id).toBe(state === 'exited' ? 'created-thread' : 'old-primary')
    expect(f.createSession).toHaveBeenCalledTimes(state === 'exited' ? 1 : 0)
  }
)

it('keeps the old primary if another turn starts while creating its model replacement', async () => {
  const f = fixture('old-primary', undefined, 'grok')
  let state: 'exited' | 'live' = 'exited'
  f.adapter.inspectExecutionState = vi.fn(async () => state)
  f.createSession.mockImplementationOnce(async () => {
    state = 'live'
    return { runtimeSessionId: 'created-thread' }
  })
  const result = await createNativeChatSession(
    { agent: 'grok', managedAgentId: f.agent.id, model: 'grok-4.7' },
    f.adapters,
    f.store,
    { model: 'grok-4.7', replaceSessionId: 'old-primary' }
  )
  expect(result).toMatchObject({ ok: true, sessionId: 'old-primary' })
  expect(f.agent.providerSession?.id).toBe('old-primary')
})

it('does not accept a renderer model as trusted tier configuration', async () => {
  const f = fixture(undefined, undefined, 'grok')
  await createNativeChatSession(
    { agent: 'grok', managedAgentId: f.agent.id, model: 'untrusted-model' },
    f.adapters,
    f.store
  )
  expect(f.createSession).toHaveBeenCalledWith(
    expect.not.objectContaining({ model: expect.anything() })
  )
})
