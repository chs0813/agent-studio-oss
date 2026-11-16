import type { NativeSessionToolSet } from '../../shared/native-session-tool-types'
import { describe, expect, it, vi } from 'vitest'
import type {
  NativeSessionAdapter,
  NativeSessionBinding
} from '../../shared/native-session-adapter-types'
import { NATIVE_SESSION_CAPABILITY_PROFILES } from '../../shared/agent-studio/native-session-capability-types'
import { mintOpenClawGatewaySessionKey } from '../../shared/openclaw-gateway-session'
import { createIsolatedNativeSession } from './native-isolated-session-creation'

function fixture() {
  const createSession = vi.fn(
    async (_binding: NativeSessionBinding, _tools?: NativeSessionToolSet) => ({
      runtimeSessionId: 'runtime-child',
      providerSessionId: 'durable-child'
    })
  )
  const adapter: NativeSessionAdapter = {
    capabilities: NATIVE_SESSION_CAPABILITY_PROFILES.nativeCli,
    createSession,
    resume: async () => ({ runtimeSessionId: 'unused', messages: [] }),
    send: async () => {},
    abort: async () => {},
    onEvent: () => () => {},
    close: async () => {}
  }
  return { adapter, createSession }
}

describe('isolated native session creation in a task workspace', () => {
  it.each(['claude', 'codex', 'grok', 'hermes', 'openclaw', 'opencode', 'workbuddy'] as const)(
    '%s keeps source identity/configuration while creating in a different cwd',
    async (agent) => {
      const f = fixture()
      const source: NativeSessionBinding = {
        agent,
        sessionId: 'parent-session',
        managedAgentId: 'stable-agent',
        agentInstanceId: 'worker',
        cwd: '/default',
        transcriptPath: '/default/parent.jsonl',
        model: 'configured-model',
        effort: 'high'
      }
      const before = structuredClone(source)
      const created = await createIsolatedNativeSession(f.adapter, source, '/task', 'task-run')
      expect(created).toEqual({
        runtimeSessionId: 'runtime-child',
        providerSessionId: 'durable-child'
      })
      expect(f.createSession.mock.calls[0]?.[0]).toEqual({
        agent,
        managedAgentId: 'stable-agent',
        agentInstanceId: 'worker',
        sourceSessionId: 'parent-session',
        cwd: '/task',
        model: 'configured-model',
        effort: 'high',
        sessionId:
          agent === 'openclaw'
            ? mintOpenClawGatewaySessionKey({
                managedAgentId: 'stable-agent',
                agentInstanceId: 'worker',
                conversationId: 'task-run'
              })
            : ''
      })
      expect(source).toEqual(before)
    }
  )

  it('preserves an explicit metadata source when no parent session is selected', async () => {
    const f = fixture()
    await createIsolatedNativeSession(
      f.adapter,
      {
        agent: 'workbuddy',
        sessionId: '',
        managedAgentId: 'stable-agent',
        sourceSessionId: 'original-app-row'
      },
      '/task',
      'task-run'
    )
    expect(f.createSession.mock.calls[0]?.[0].sourceSessionId).toBe('original-app-row')
  })

  it.each([
    '/native/profiles/muse/sessions/parent.jsonl',
    'C:/native/profiles/muse/sessions/parent.jsonl'
  ])('keeps the Hermes profile from original metadata: %s', async (transcriptPath) => {
    const f = fixture()
    await createIsolatedNativeSession(
      f.adapter,
      {
        agent: 'hermes',
        sessionId: 'parent',
        managedAgentId: 'stable-agent',
        transcriptPath
      },
      '/task',
      'run'
    )
    expect(f.createSession.mock.calls[0]?.[0]).toMatchObject({
      agentInstanceId: 'muse',
      sourceSessionId: 'parent'
    })
    expect(f.createSession.mock.calls[0]?.[0]).not.toHaveProperty('transcriptPath')
  })

  it('keeps the OpenClaw Agent from its original gateway key without using the default main Agent', async () => {
    const f = fixture()
    await createIsolatedNativeSession(
      f.adapter,
      {
        agent: 'openclaw',
        sessionId: 'agent:worker:original',
        managedAgentId: 'stable-agent'
      },
      '/task',
      'run'
    )
    expect(f.createSession.mock.calls[0]?.[0]).toMatchObject({
      agentInstanceId: 'worker',
      sourceSessionId: 'agent:worker:original',
      sessionId: mintOpenClawGatewaySessionKey({
        managedAgentId: 'stable-agent',
        agentInstanceId: 'worker',
        conversationId: 'run'
      })
    })
    await expect(
      createIsolatedNativeSession(f.adapter, { agent: 'openclaw', sessionId: '' }, '/task', 'run')
    ).rejects.toThrow('native_session_creation_agent_identity_required')
    expect(f.createSession).toHaveBeenCalledTimes(1)
  })

  it.each([false, true])(
    'only forwards tools supported by the original adapter (%s)',
    async (supportsTools) => {
      const f = fixture()
      const tools: NativeSessionToolSet = {
        definitions: [],
        execute: async () => ({ success: true, text: 'done' })
      }
      await createIsolatedNativeSession(
        { ...f.adapter, ...(supportsTools ? { supportsTools: true as const } : {}) },
        {
          agent: 'codex',
          sessionId: 'parent',
          managedAgentId: 'stable-agent'
        },
        '/task',
        'run',
        tools
      )
      expect(f.createSession.mock.calls[0]).toHaveLength(supportsTools ? 2 : 1)
      if (supportsTools) {
        expect(f.createSession.mock.calls[0]?.[1]).toBe(tools)
      }
    }
  )

  it('requires a creation capability and propagates a native creation failure', async () => {
    const f = fixture()
    const binding: NativeSessionBinding = { agent: 'codex', sessionId: 'parent' }
    await expect(
      createIsolatedNativeSession(
        { ...f.adapter, createSession: undefined },
        binding,
        '/task',
        'run'
      )
    ).rejects.toThrow('native_session_creation_unsupported')
    f.createSession.mockRejectedValueOnce(new Error('native backend unavailable'))
    await expect(createIsolatedNativeSession(f.adapter, binding, '/task', 'run')).rejects.toThrow(
      'native backend unavailable'
    )
    expect(binding.sessionId).toBe('parent')
  })
})
