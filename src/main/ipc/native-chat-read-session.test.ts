import { describe, expect, it, vi } from 'vitest'
import { NATIVE_SESSION_CAPABILITY_PROFILES } from '../../shared/agent-studio/collaboration-kernel-types'
import type { NativeSessionAdapter } from '../../shared/native-session-adapter-types'
import { readNativeChatSession } from './native-chat-read-session'

describe('readNativeChatSession Gateway routing', () => {
  it.each([
    ['claude', NATIVE_SESSION_CAPABILITY_PROFILES.nativeCli],
    ['codex', NATIVE_SESSION_CAPABILITY_PROFILES.codexAppServer],
    ['grok', NATIVE_SESSION_CAPABILITY_PROFILES.grokAcp],
    ['hermes', NATIVE_SESSION_CAPABILITY_PROFILES.hermesGateway],
    ['openclaw', NATIVE_SESSION_CAPABILITY_PROFILES.openclawAcp],
    ['workbuddy', NATIVE_SESSION_CAPABILITY_PROFILES.workbuddyAcp]
  ] as const)(
    'retains the exact %s managed owner and directory during history replay',
    async (agent, capabilities) => {
      const binding = {
        agent,
        sessionId: 'sdk-created-session',
        cwd: '/original/sdk-workspace',
        managedAgentId: 'existing-workbuddy-agent'
      } as const
      const messages = [
        {
          id: 'native-message',
          role: 'user' as const,
          blocks: [],
          timestamp: 1,
          source: 'transcript' as const
        }
      ]
      const readHistory = vi.fn(async (value) => {
        expect(value).toMatchObject(binding)
        return messages
      })
      const adapter = {
        historySource: 'adapter' as const,
        capabilities,
        readHistory,
        resume: vi.fn(async () => ({ runtimeSessionId: binding.sessionId, messages: [] })),
        send: vi.fn(),
        abort: vi.fn(),
        onEvent: vi.fn(() => () => undefined),
        close: vi.fn()
      } satisfies NativeSessionAdapter
      await expect(readNativeChatSession(binding, new Map([[agent, adapter]]))).resolves.toEqual({
        messages
      })
      expect(readHistory).toHaveBeenCalledWith(expect.objectContaining(binding), 300)
      expect(adapter.resume).not.toHaveBeenCalled()
    }
  )

  it('does not resume Hermes after an authoritative history read failure', async () => {
    const resume = vi.fn(async () => ({ runtimeSessionId: 'runtime', messages: [] }))
    const adapter = {
      historySource: 'adapter' as const,
      capabilities: NATIVE_SESSION_CAPABILITY_PROFILES.hermesGateway,
      readHistory: vi.fn().mockRejectedValue(new Error('Hermes history session identity mismatch')),
      resume,
      send: vi.fn(),
      abort: vi.fn(),
      onEvent: vi.fn(() => () => undefined),
      close: vi.fn()
    } satisfies NativeSessionAdapter
    expect(
      await readNativeChatSession(
        { agent: 'hermes', sessionId: 'a' },
        new Map([['hermes', adapter]])
      )
    ).toEqual({ error: 'Hermes history session identity mismatch' })
    expect(adapter.readHistory).toHaveBeenCalledWith(
      { agent: 'hermes', sessionId: 'a', transcriptPath: undefined },
      300
    )
    expect(resume).not.toHaveBeenCalled()
  })

  it('uses a durable history reader before starting an ACP resume', async () => {
    const readHistory = vi.fn(async () => [
      {
        id: 'sqlite-user-1',
        role: 'user' as const,
        blocks: [{ type: 'text' as const, text: 'from SQLite' }],
        timestamp: 1,
        source: 'transcript' as const
      }
    ])
    const resume = vi.fn(async () => ({ runtimeSessionId: 'runtime', messages: [] }))
    const adapter = {
      historySource: 'adapter' as const,
      capabilities: NATIVE_SESSION_CAPABILITY_PROFILES.openclawAcp,
      readHistory,
      resume,
      send: vi.fn(),
      abort: vi.fn(),
      onEvent: vi.fn(() => () => undefined),
      close: vi.fn()
    } satisfies NativeSessionAdapter

    await expect(
      readNativeChatSession(
        { agent: 'openclaw', sessionId: 'agent:main:history-1', limit: 1 },
        new Map([['openclaw', adapter]])
      )
    ).resolves.toMatchObject({ messages: [{ id: 'sqlite-user-1' }] })

    expect(readHistory).toHaveBeenCalledWith(
      { agent: 'openclaw', sessionId: 'agent:main:history-1', transcriptPath: undefined },
      1
    )
    expect(resume).not.toHaveBeenCalled()
  })

  it('falls back to OpenClaw Gateway replay when a legacy SQLite placeholder has no messages', async () => {
    const adapter = {
      historySource: 'adapter' as const,
      capabilities: NATIVE_SESSION_CAPABILITY_PROFILES.openclawAcp,
      readHistory: vi.fn(async () => []),
      resume: vi.fn(async () => ({
        runtimeSessionId: 'agent:rose:main',
        messages: [
          {
            id: 'gateway-user-1',
            role: 'user' as const,
            blocks: [{ type: 'text' as const, text: 'from Gateway' }],
            timestamp: 1,
            source: 'transcript' as const
          }
        ]
      })),
      send: vi.fn(),
      abort: vi.fn(),
      onEvent: vi.fn(() => () => undefined),
      close: vi.fn()
    } satisfies NativeSessionAdapter

    await expect(
      readNativeChatSession(
        { agent: 'openclaw', sessionId: 'agent:rose:main', limit: 50 },
        new Map([['openclaw', adapter]])
      )
    ).resolves.toMatchObject({ messages: [{ id: 'gateway-user-1' }] })
    expect(adapter.resume).toHaveBeenCalledOnce()
  })

  it('forwards the authoritative transcript path into the Hermes binding', async () => {
    const resume = vi.fn(async () => ({ runtimeSessionId: 'runtime', messages: [] }))
    const adapter = {
      historySource: 'adapter' as const,
      capabilities: NATIVE_SESSION_CAPABILITY_PROFILES.hermesGateway,
      resume,
      send: vi.fn(),
      abort: vi.fn(),
      onEvent: vi.fn(() => () => undefined),
      close: vi.fn()
    } satisfies NativeSessionAdapter

    await readNativeChatSession(
      {
        agent: 'hermes',
        sessionId: 'seer-session',
        transcriptPath: '/Users/ada/.hermes/profiles/seer/sessions/session_seer.json'
      },
      new Map([['hermes', adapter]])
    )

    expect(resume).toHaveBeenCalledWith({
      agent: 'hermes',
      sessionId: 'seer-session',
      transcriptPath: '/Users/ada/.hermes/profiles/seer/sessions/session_seer.json'
    })
  })

  it('resumes OpenClaw through the ACP adapter instead of a transcript file', async () => {
    const resume = vi.fn(async () => ({ runtimeSessionId: 'agent:main:created-1', messages: [] }))
    const adapter = {
      historySource: 'adapter' as const,
      capabilities: NATIVE_SESSION_CAPABILITY_PROFILES.openclawAcp,
      resume,
      send: vi.fn(),
      abort: vi.fn(),
      onEvent: vi.fn(() => () => undefined),
      close: vi.fn()
    } satisfies NativeSessionAdapter

    await expect(
      readNativeChatSession(
        {
          agent: 'openclaw',
          sessionId: 'agent:main:created-1'
        },
        new Map([['openclaw', adapter]])
      )
    ).resolves.toEqual({ messages: [] })

    expect(resume).toHaveBeenCalledWith({
      agent: 'openclaw',
      sessionId: 'agent:main:created-1'
    })
  })
})
