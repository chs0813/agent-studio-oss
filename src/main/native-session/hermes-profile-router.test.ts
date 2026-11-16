import { afterEach, describe, expect, it, vi } from 'vitest'
import { NATIVE_SESSION_CAPABILITY_PROFILES } from '../../shared/agent-studio/collaboration-kernel-types'
import type {
  NativeSessionAdapter,
  NativeSessionBinding,
  NativeSessionEvent
} from '../../shared/native-session-adapter-types'
import {
  HermesProfileRouterAdapter,
  hermesProfileFromTranscriptPath
} from './hermes-profile-router'

class FakeAdapter implements NativeSessionAdapter {
  readonly capabilities = NATIVE_SESSION_CAPABILITY_PROFILES.hermesGateway
  readonly resume = vi.fn(async (binding: NativeSessionBinding) => ({
    runtimeSessionId: `runtime:${binding.sessionId}`,
    messages: []
  }))
  readonly send = vi.fn(async () => undefined)
  readonly abort = vi.fn(async () => undefined)
  readonly close = vi.fn(async () => undefined)

  onEvent(_listener: (event: NativeSessionEvent) => void): () => void {
    return () => undefined
  }
}

describe('HermesProfileRouterAdapter', () => {
  it('keeps legacy history readable but refuses MCP additions on the gateway transport', async () => {
    const native = new FakeAdapter()
    const router = new HermesProfileRouterAdapter({
      transport: 'gateway',
      createAdapter: () => native,
      resolveMcpServers: async () => [
        { name: 'notes', server: { transport: 'stdio', command: 'fixture', args: [] } }
      ]
    })
    const binding = { agent: 'hermes', sessionId: 'original' }
    try {
      await router.resume(binding)
      await expect(router.send(binding, 'text')).rejects.toThrow('studio_mcp_transport_unsupported')
      expect(native.send).not.toHaveBeenCalled()
      expect(native.resume).toHaveBeenCalledOnce()
    } finally {
      await router.close()
    }
  })
  it('preserves the saved final identity when cold-verifying through the original profile', async () => {
    const verifyDurableTurn = vi.fn(async () => ({ reply: 'original summary', messageId: '14' }))
    const native = Object.assign(new FakeAdapter(), { verifyDurableTurn })
    const createAdapter = vi.fn(() => native)
    const router = new HermesProfileRouterAdapter({ createAdapter })
    const binding = { agent: 'hermes', sessionId: 'stored', agentInstanceId: 'muse' }
    const turnId = 'hermes-receipt:original'
    const messageId = `${turnId}:row:14`
    try {
      expect(await router.verifyDurableTurn(binding, turnId, 'whole film', messageId)).toEqual({
        reply: 'original summary',
        messageId: '14'
      })
      expect(createAdapter).toHaveBeenCalledWith('muse')
      expect(verifyDurableTurn).toHaveBeenCalledExactlyOnceWith(
        binding,
        turnId,
        'whole film',
        messageId
      )
      expect(native.resume).not.toHaveBeenCalled()
      expect(native.send).not.toHaveBeenCalled()
    } finally {
      await router.close()
    }
  })

  it.each(['muse', 'default'])(
    'preserves the original %s receipt scope and enriches ordinary events',
    async (profile) => {
      const native = new FakeAdapter()
      let emit: (event: NativeSessionEvent) => void = () => {}
      native.onEvent = (listener) => {
        emit = listener
        return () => {}
      }
      const router = new HermesProfileRouterAdapter({ createAdapter: () => native })
      const binding = {
        agent: 'hermes',
        sessionId: 'original',
        managedAgentId: 'managed',
        transcriptPath:
          profile === 'default'
            ? '/tmp/hermes/sessions/original.json'
            : '/tmp/hermes/profiles/muse/sessions/original.json'
      }
      const listener = vi.fn()
      router.onEvent(listener)
      await router.resume({ ...binding, agentInstanceId: profile })
      const lifecycle = {
        state: 'completed' as const,
        turnId: 'hermes-receipt:original-turn',
        timestamp: 1
      }
      emit({ binding, lifecycle })
      expect(listener).toHaveBeenLastCalledWith({ binding, lifecycle })
      const ordinaryLifecycle = { ...lifecycle, turnId: 'ordinary-turn' }
      emit({ binding: { agent: 'hermes', sessionId: 'original' }, lifecycle: ordinaryLifecycle })
      expect(listener).toHaveBeenLastCalledWith({
        binding: { agent: 'hermes', sessionId: 'original', agentInstanceId: profile },
        lifecycle: ordinaryLifecycle
      })
      await router.close()
    }
  )

  afterEach(() => vi.unstubAllEnvs())

  it('reads reports only through the existing unique session profile without launching a backend', async () => {
    const facts = {
      sessionId: 'a',
      source: 'session.resume',
      observedAt: '2026-10-04T00:00:00Z',
      model: 'observed',
      modelProvider: null,
      approvalPolicy: null,
      sandbox: null
    } as const
    const getRuntimeFacts = vi.fn(() => facts)
    const backend = Object.assign(new FakeAdapter(), { getRuntimeFacts })
    const createAdapter = vi.fn(() => backend)
    const router = new HermesProfileRouterAdapter({ createAdapter })
    expect(router.getRuntimeFacts('a')).toBeNull()
    expect(createAdapter).not.toHaveBeenCalled()
    await router.resume({ agent: 'hermes', sessionId: 'a', agentInstanceId: 'profile-a' })
    expect(router.getRuntimeFacts('a')).toEqual(facts)
    expect(getRuntimeFacts).toHaveBeenCalledExactlyOnceWith('a')
    expect(createAdapter).toHaveBeenCalledTimes(1)
    await router.resume({ agent: 'hermes', sessionId: 'a', agentInstanceId: 'profile-b' })
    expect(router.getRuntimeFacts('a')).toBeNull()
    expect(getRuntimeFacts).toHaveBeenCalledTimes(1)
    await router.close()
    expect(router.getRuntimeFacts('a')).toBeNull()
  })

  it('reports execution only from an existing profile backend, never launching one to ask', async () => {
    const inspectExecutionState = vi.fn(async () => 'exited' as const)
    const backend = Object.assign(new FakeAdapter(), { inspectExecutionState })
    const createAdapter = vi.fn(() => backend)
    const router = new HermesProfileRouterAdapter({ createAdapter })
    const binding = { agent: 'hermes', sessionId: 'a', agentInstanceId: 'seer' } as const
    expect(await router.inspectExecutionState(binding)).toBe('unverifiable')
    expect(createAdapter).not.toHaveBeenCalled()
    await router.resume(binding)
    expect(await router.inspectExecutionState(binding, 'turn-1')).toBe('exited')
    expect(inspectExecutionState).toHaveBeenCalledWith(binding, 'turn-1')
    expect(await router.inspectExecutionState({ ...binding, agentInstanceId: '../bad' })).toBe(
      'unverifiable'
    )
  })

  it('routes bounded history to its profile without resuming execution', async () => {
    const readHistory = vi.fn().mockResolvedValue([])
    const backend = Object.assign(new FakeAdapter(), { readHistory })
    const createAdapter = vi.fn(() => backend)
    const router = new HermesProfileRouterAdapter({ createAdapter })
    const binding = { agent: 'hermes', sessionId: 'a', agentInstanceId: 'seer' } as const
    expect(await router.readHistory(binding, 200)).toEqual([])
    expect(createAdapter).toHaveBeenCalledWith('seer')
    expect(readHistory).toHaveBeenCalledWith(binding, 200)
    expect(backend.resume).not.toHaveBeenCalled()
    await router.close()
  })

  it('does not remember a profile after its history read fails', async () => {
    const seer = Object.assign(new FakeAdapter(), {
      readHistory: vi.fn().mockRejectedValue(new Error('identity mismatch'))
    })
    const defaultBackend = new FakeAdapter()
    const createAdapter = vi.fn((profile: string | null) =>
      profile === 'seer' ? seer : defaultBackend
    )
    const router = new HermesProfileRouterAdapter({ createAdapter })
    await expect(
      router.readHistory({ agent: 'hermes', sessionId: 'a', agentInstanceId: 'seer' }, 20)
    ).rejects.toThrow('identity mismatch')
    await router.resume({ agent: 'hermes', sessionId: 'a' })
    expect(defaultBackend.resume).toHaveBeenCalledOnce()
    expect(seer.resume).not.toHaveBeenCalled()
    await router.close()
  })

  it('remembers a profile only after a successful authoritative history read', async () => {
    const backend = Object.assign(new FakeAdapter(), { readHistory: vi.fn().mockResolvedValue([]) })
    const createAdapter = vi.fn(() => backend)
    const router = new HermesProfileRouterAdapter({ createAdapter })
    await router.readHistory({ agent: 'hermes', sessionId: 'a', agentInstanceId: 'seer' }, 20)
    await router.resume({ agent: 'hermes', sessionId: 'a' })
    expect(createAdapter).toHaveBeenCalledTimes(1)
    expect(createAdapter).toHaveBeenCalledWith('seer')
    expect(backend.resume).toHaveBeenCalledOnce()
    await router.close()
  })

  it('does not start a profile backend to inspect its planned owner', async () => {
    vi.stubEnv('HERMES_HOME', '/tmp/planned-hermes')
    const router = new HermesProfileRouterAdapter()
    expect(
      router.getNativeSessionOwner({ agent: 'hermes', sessionId: 'a', agentInstanceId: 'research' })
    ).toEqual({
      provider: 'hermes',
      home: '/tmp/planned-hermes',
      profile: 'research'
    })
    expect(router.getNativeSessionOwner({ agent: 'codex', sessionId: 'a' })).toBeNull()
    await router.close()
  })

  it('reads an existing custom backend owner and never guesses or creates one during inspection', async () => {
    const native = { provider: 'hermes' as const, home: '/tmp/actual-hermes', profile: 'research' }
    const backend = Object.assign(new FakeAdapter(), { getNativeSessionOwner: vi.fn(() => native) })
    const createAdapter = vi.fn(() => backend)
    const router = new HermesProfileRouterAdapter({ createAdapter })
    const binding = { agent: 'hermes', sessionId: 'a', agentInstanceId: 'research' } as const
    expect(router.getNativeSessionOwner(binding)).toBeNull()
    expect(createAdapter).not.toHaveBeenCalled()
    await router.resume(binding)
    vi.stubEnv('HERMES_HOME', '/tmp/unrelated-hermes')
    expect(router.getNativeSessionOwner(binding)).toEqual(native)
    expect(backend.getNativeSessionOwner).toHaveBeenCalledWith(binding)
    expect(createAdapter).toHaveBeenCalledTimes(1)
    await router.close()
  })

  it('fails closed for an existing backend without an owner contract', async () => {
    const router = new HermesProfileRouterAdapter({ createAdapter: () => new FakeAdapter() })
    const binding = { agent: 'hermes', sessionId: 'a' } as const
    await router.resume(binding)
    expect(router.getNativeSessionOwner(binding)).toBeNull()
    await router.close()
  })

  it('derives only an explicit profile directory from Hermes transcript paths', () => {
    expect(
      hermesProfileFromTranscriptPath('/Users/ada/.hermes/profiles/trader/state.db#native-id')
    ).toBe('trader')
    expect(
      hermesProfileFromTranscriptPath(
        '/Users/ada/.hermes/profiles/trader/sessions/session_trader.json'
      )
    ).toBe('trader')
    expect(
      hermesProfileFromTranscriptPath('/Users/ada/.hermes/sessions/session_main.json')
    ).toBeNull()
    expect(
      hermesProfileFromTranscriptPath('/tmp/profiles/trader/not-sessions/file.json')
    ).toBeNull()
  })

  it('routes each profile to one lazy backend and remembers it for later sends', async () => {
    const adapters = new Map<string, FakeAdapter>()
    const createAdapter = vi.fn((profile: string | null) => {
      const adapter = new FakeAdapter()
      adapters.set(profile ?? 'default', adapter)
      return adapter
    })
    const router = new HermesProfileRouterAdapter({ createAdapter })
    const seer = {
      agent: 'hermes',
      sessionId: 'seer-session',
      transcriptPath: '/Users/ada/.hermes/profiles/seer/sessions/session_seer.json'
    } as const
    const trader = {
      agent: 'hermes',
      sessionId: 'trader-session',
      transcriptPath: '/Users/ada/.hermes/profiles/trader/sessions/session_trader.json'
    } as const

    await router.resume(seer)
    await router.resume(trader)
    await router.resume(seer)
    await router.send({ agent: 'hermes', sessionId: 'seer-session' }, 'profile-safe')

    expect(createAdapter.mock.calls.map(([profile]) => profile)).toEqual(['seer', 'trader'])
    expect(adapters.get('seer')?.resume).toHaveBeenCalledTimes(2)
    expect(adapters.get('seer')?.send).toHaveBeenCalledWith(
      { agent: 'hermes', sessionId: 'seer-session' },
      'profile-safe'
    )
    expect(adapters.get('trader')?.send).not.toHaveBeenCalled()

    await router.close()
    expect(adapters.get('seer')?.close).toHaveBeenCalledTimes(1)
    expect(adapters.get('trader')?.close).toHaveBeenCalledTimes(1)
  })

  it('fails closed when the same session id exists in more than one profile', async () => {
    const adapters = new Map<string, FakeAdapter>()
    const router = new HermesProfileRouterAdapter({
      createAdapter: (profile) => {
        const adapter = new FakeAdapter()
        adapters.set(profile ?? 'default', adapter)
        return adapter
      }
    })

    await router.resume({
      agent: 'hermes',
      sessionId: 'shared-id',
      transcriptPath: '/Users/ada/.hermes/profiles/seer/sessions/session_shared.json'
    })
    await router.resume({
      agent: 'hermes',
      sessionId: 'shared-id',
      transcriptPath: '/Users/ada/.hermes/profiles/trader/sessions/session_shared.json'
    })

    await expect(
      router.send({ agent: 'hermes', sessionId: 'shared-id' }, 'must-not-drift')
    ).rejects.toThrow('ambiguous across profiles')
    await router.send(
      {
        agent: 'hermes',
        sessionId: 'shared-id',
        transcriptPath: '/Users/ada/.hermes/profiles/seer/sessions/session_shared.json'
      },
      'seer-only'
    )

    expect(adapters.get('seer')?.send).toHaveBeenCalledTimes(1)
    expect(adapters.get('trader')?.send).not.toHaveBeenCalled()
  })
})
