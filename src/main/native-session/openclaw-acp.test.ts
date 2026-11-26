import { OpenClawAcpTestChild as FakeChild } from './openclaw-acp-child.fixture'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { writeOpenClawScanStore } from '../ai-vault/session-scanner-openclaw-sqlite-fixtures'
import { OpenClawAcpSessionAdapter } from './openclaw-acp'

describe('OpenClawAcpSessionAdapter', () => {
  it('shares one ACP load and exposes native context telemetry to concurrent readers', async () => {
    const child = new FakeChild({ emitContextOnLoad: true })
    const adapter = new OpenClawAcpSessionAdapter({
      command: 'openclaw-test',
      spawnProcess: vi.fn(() => child as never),
      requestTimeoutMs: 1_000
    })
    const binding = { agent: 'openclaw' as const, sessionId: 'agent:rose:main' }
    try {
      await Promise.all([adapter.resume(binding), adapter.resume(binding)])
      expect(child.requests.filter(({ method }) => method === 'session/load')).toHaveLength(1)
      expect(adapter.getContext(binding).contextUsage).toMatchObject({
        measurement: 'current_context',
        usedTokens: 37_348,
        contextWindowTokens: 200_000
      })
    } finally {
      await adapter.close()
    }
  })

  it('rechecks a revoked Room grant after ACP resume and before prompt submission', async () => {
    const child = new FakeChild()
    const adapter = new OpenClawAcpSessionAdapter({
      command: 'openclaw-test',
      spawnProcess: vi.fn(() => child as never),
      requestTimeoutMs: 1_000
    })
    const binding = { agent: 'openclaw' as const, sessionId: 'agent:main:guarded-room' }
    let revoked = false
    const beforeSend = vi.fn(() => {
      if (revoked) {
        throw new Error('room_grant_revoked')
      }
    })
    const states: string[] = []
    adapter.onEvent((event) => {
      if (event.lifecycle) {
        states.push(event.lifecycle.state)
      }
    })

    const sending = adapter.sendWithReceipt(binding, 'not permitted', { beforeSend })
    revoked = true
    await expect(sending).rejects.toThrow('room_grant_revoked')
    expect(beforeSend).toHaveBeenCalledOnce()
    expect(child.requests.map(({ method }) => method)).toEqual(['initialize', 'session/load'])
    expect(states).toEqual([])

    revoked = false
    await expect(adapter.sendWithReceipt(binding, 'permitted', { beforeSend })).resolves.toEqual({
      turnId: expect.stringMatching(/^openclaw-turn:agent:main:guarded-room:/)
    })
    expect(child.requests.filter(({ method }) => method === 'session/prompt')).toHaveLength(1)
    await adapter.close()
  })

  it('checks the guard before model mutation and again if revoked while patching', async () => {
    const child = new FakeChild()
    let finishPatch: (() => void) | undefined
    const patchSessionModel = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finishPatch = resolve
        })
    )
    const adapter = new OpenClawAcpSessionAdapter({
      command: 'openclaw-test',
      spawnProcess: vi.fn(() => child as never),
      patchSessionModel,
      requestTimeoutMs: 1_000
    })
    const binding = {
      agent: 'openclaw' as const,
      sessionId: 'agent:main:model-guard',
      model: 'agentgateway/agent-gateway-auto'
    }
    let revoked = true
    const beforeSend = vi.fn(() => {
      if (revoked) {
        throw new Error('room_grant_revoked')
      }
    })

    await expect(
      adapter.sendWithReceipt(binding, 'blocked', { beforeSend, beforeMutation: beforeSend })
    ).rejects.toThrow('room_grant_revoked')
    expect(patchSessionModel).not.toHaveBeenCalled()
    revoked = false
    const sending = adapter.sendWithReceipt(binding, 'revoked during patch', {
      beforeSend,
      beforeMutation: beforeSend
    })
    await vi.waitFor(() => expect(patchSessionModel).toHaveBeenCalledOnce())
    revoked = true
    finishPatch?.()
    await expect(sending).rejects.toThrow('room_grant_revoked')
    expect(child.requests.some(({ method }) => method === 'session/prompt')).toBe(false)
    await adapter.close()
  })

  it('resolves a cold-restored provider UUID through SQLite before resuming through ACP', async () => {
    const root = await mkdtemp(join(tmpdir(), 'orca-openclaw-binding-'))
    await createOpenClawSqliteStore(root, 'agent:main:durable-conversation', 'legacy-uuid')
    const child = new FakeChild()
    const spawnProcess = vi.fn(() => child as never)
    const adapter = new OpenClawAcpSessionAdapter({
      command: 'openclaw-test',
      stateDir: root,
      spawnProcess,
      requestTimeoutMs: 1_000
    })

    try {
      await expect(
        adapter.resume({
          agent: 'openclaw',
          sessionId: 'legacy-uuid'
        })
      ).resolves.toMatchObject({ runtimeSessionId: 'agent:main:durable-conversation' })
      expect(spawnProcess).toHaveBeenCalledWith(
        expect.any(String),
        expect.arrayContaining(['--session', 'agent:main:durable-conversation']),
        expect.objectContaining({
          env: expect.objectContaining({
            ORCA_AGENT_SESSION_ID: 'agent:main:durable-conversation',
            OPENCLAW_HIDE_BANNER: '1',
            OPENCLAW_SUPPRESS_NOTES: '1'
          })
        })
      )
      const spawned = spawnProcess.mock.calls as unknown as [
        string,
        string[],
        { env?: NodeJS.ProcessEnv }
      ][]
      expect(spawned[0]?.[2].env?.OPENCLAW_BROWSER_HEADLESS).toBeUndefined()
      expect(spawned[0]?.[2].env?.OPENCLAW_SKIP_BROWSER_CONTROL_SERVER).toBeUndefined()
    } finally {
      await adapter.close()
      await rm(root, { recursive: true, force: true })
    }
  })

  it('creates a Gateway session, persists the returned key, and resumes it after restart', async () => {
    const child = new FakeChild()
    const spawnProcess = vi.fn((..._args: unknown[]) => child as never)
    const onSessionCreated = vi.fn()
    const adapter = new OpenClawAcpSessionAdapter({
      command: 'openclaw-test',
      spawnProcess,
      requestTimeoutMs: 1_000,
      onSessionCreated
    })
    const events: unknown[] = []
    adapter.onEvent((event) => events.push(event))
    const binding = {
      agent: 'openclaw' as const,
      sessionId: 'pending-create',
      managedAgentId: 'managed-agent-1',
      cwd: '/workspace'
    }

    const created = await adapter.createSession!(binding)

    expect(created.runtimeSessionId).toBe('agent:main:studio-managed-agent-1')
    expect(onSessionCreated).toHaveBeenCalledWith({
      ...binding,
      sessionId: 'agent:main:studio-managed-agent-1'
    })
    expect(spawnProcess).toHaveBeenCalledTimes(1)
    expect(spawnProcess).toHaveBeenCalledWith(
      expect.any(String),
      expect.arrayContaining(['acp', '--session', 'agent:main:studio-managed-agent-1']),
      expect.objectContaining({ cwd: '/workspace' })
    )
    expect(child.requests.map((request) => request.method)).toEqual(['initialize', 'session/new'])
    // The bridge must be reachable under the new Gateway key, not the
    // placeholder, so a later resume reuses the same process and session.
    await expect(
      adapter.resume({ ...binding, sessionId: created.runtimeSessionId })
    ).resolves.toMatchObject({ runtimeSessionId: 'agent:main:studio-managed-agent-1' })
    expect(spawnProcess).toHaveBeenCalledTimes(1)
    expect(child.requests.some((request) => request.method === 'session/load')).toBe(false)

    await adapter.close()
    expect(child.killed).toBe(true)
  })

  it('returns the durable key for the calling conversation owner to persist', async () => {
    const spawnProcess = vi.fn(() => new FakeChild() as never)
    const adapter = new OpenClawAcpSessionAdapter({
      command: 'openclaw-test',
      spawnProcess,
      requestTimeoutMs: 1_000
    })
    await expect(
      adapter.createSession!({
        agent: 'openclaw' as const,
        sessionId: 'pending-create',
        managedAgentId: 'managed-agent-1'
      })
    ).resolves.toMatchObject({ runtimeSessionId: 'agent:main:studio-managed-agent-1' })
    expect(spawnProcess).toHaveBeenCalledTimes(1)
    await adapter.close()
  })

  it('rejects create before Gateway minting when the Studio Agent identity is missing', async () => {
    const spawnProcess = vi.fn(() => new FakeChild() as never)
    const onSessionCreated = vi.fn()
    const adapter = new OpenClawAcpSessionAdapter({
      command: 'openclaw-test',
      spawnProcess,
      requestTimeoutMs: 1_000,
      onSessionCreated
    })
    await expect(
      adapter.createSession!({ agent: 'openclaw' as const, sessionId: 'pending-create' })
    ).rejects.toThrow('OpenClaw session create requires a managedAgentId')
    expect(spawnProcess).not.toHaveBeenCalled()
    expect(onSessionCreated).not.toHaveBeenCalled()
    await adapter.close()
  })

  it('isolates concurrent creates so two managed Agents do not share one ACP spawn', async () => {
    const first = new FakeChild()
    const second = new FakeChild()
    const spawnProcess = vi.fn((..._args: unknown[]) => {
      return (spawnProcess.mock.calls.length === 1 ? first : second) as never
    })
    const adapter = new OpenClawAcpSessionAdapter({
      command: 'openclaw-test',
      spawnProcess,
      requestTimeoutMs: 1_000,
      onSessionCreated: vi.fn()
    })

    const [createdA, createdB] = await Promise.all([
      adapter.createSession!({
        agent: 'openclaw' as const,
        sessionId: 'pending-create',
        managedAgentId: 'managed-agent-1'
      }),
      adapter.createSession!({
        agent: 'openclaw' as const,
        sessionId: 'pending-create',
        managedAgentId: 'managed-agent-2'
      })
    ])

    expect(createdA.runtimeSessionId).toBe('agent:main:studio-managed-agent-1')
    expect(createdB.runtimeSessionId).toBe('agent:main:studio-managed-agent-2')
    expect(spawnProcess).toHaveBeenCalledTimes(2)
    expect(spawnProcess).toHaveBeenNthCalledWith(
      1,
      expect.any(String),
      expect.arrayContaining(['--session', 'agent:main:studio-managed-agent-1']),
      expect.any(Object)
    )
    expect(spawnProcess).toHaveBeenNthCalledWith(
      2,
      expect.any(String),
      expect.arrayContaining(['--session', 'agent:main:studio-managed-agent-2']),
      expect.any(Object)
    )
    await adapter.close()
  })

  it('rejects create when the Gateway returns no session id', async () => {
    const child = new FakeChild({ emptySessionNew: true })
    const onSessionCreated = vi.fn()
    const adapter = new OpenClawAcpSessionAdapter({
      command: 'openclaw-test',
      spawnProcess: vi.fn(() => child as never),
      requestTimeoutMs: 1_000,
      onSessionCreated
    })
    await expect(
      adapter.createSession!({
        agent: 'openclaw' as const,
        sessionId: 'pending-create',
        managedAgentId: 'managed-agent-1'
      })
    ).rejects.toThrow('OpenClaw session/new returned no session id')
    expect(onSessionCreated).not.toHaveBeenCalled()
    await adapter.close()
  })

  it('fails create when the durable writer throws after Gateway minting', async () => {
    const child = new FakeChild()
    const onSessionCreated = vi.fn(() => {
      throw new Error('OpenClaw session persist failed: managed agent not found')
    })
    const adapter = new OpenClawAcpSessionAdapter({
      command: 'openclaw-test',
      spawnProcess: vi.fn(() => child as never),
      requestTimeoutMs: 1_000,
      onSessionCreated
    })
    await expect(
      adapter.createSession!({
        agent: 'openclaw' as const,
        sessionId: 'pending-create',
        managedAgentId: 'managed-agent-1'
      })
    ).rejects.toThrow('managed agent not found')
    expect(onSessionCreated).toHaveBeenCalledOnce()
    expect(child.killed).toBe(true)
    await adapter.close()
  })

  it('resumes one Gateway session and reuses one ACP bridge across turns', async () => {
    const child = new FakeChild()
    const spawnProcess = vi.fn(() => child as never)
    const adapter = new OpenClawAcpSessionAdapter({
      command: 'openclaw-test',
      spawnProcess,
      requestTimeoutMs: 1_000
    })
    const events: unknown[] = []
    adapter.onEvent((event) => events.push(event))
    const binding = {
      agent: 'openclaw' as const,
      sessionId: 'agent:main:studio-canary',
      cwd: '/workspace'
    }

    await expect(adapter.resume(binding)).resolves.toMatchObject({
      runtimeSessionId: binding.sessionId,
      messages: []
    })
    await adapter.send(binding, '第一轮')
    await adapter.send(binding, '第二轮')

    expect(spawnProcess).toHaveBeenCalledTimes(1)
    expect(child.requests.map((request) => request.method)).toEqual([
      'initialize',
      'session/load',
      'session/prompt',
      'session/prompt'
    ])
    expect(child.requests[1]?.params).toMatchObject({
      sessionId: binding.sessionId,
      cwd: '/workspace'
    })
    expect(
      events.filter(
        (event) =>
          typeof event === 'object' &&
          event !== null &&
          'lifecycle' in event &&
          (event as { lifecycle?: { state?: string } }).lifecycle?.state === 'completed'
      )
    ).toHaveLength(2)
    expect(events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          message: expect.objectContaining({
            role: 'assistant',
            blocks: [{ type: 'text', text: '收到' }]
          })
        })
      ])
    )
    for (const event of events) {
      if (
        typeof event === 'object' &&
        event !== null &&
        'message' in event &&
        (event as { message?: { role?: string } }).message?.role === 'assistant'
      ) {
        expect((event as { message: object }).message).not.toHaveProperty('turnId')
      }
    }
    expect(events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          message: expect.objectContaining({
            role: 'user',
            blocks: [{ type: 'text', text: '第一轮' }]
          })
        }),
        expect.objectContaining({
          message: expect.objectContaining({
            role: 'user',
            blocks: [{ type: 'text', text: '第二轮' }]
          })
        })
      ])
    )

    await adapter.close()
    expect(child.killed).toBe(true)
  })

  it('returns the ACP bridge runId as the exact Room turn receipt', async () => {
    const child = new FakeChild({ promptRunId: 'openclaw-run-1' })
    const adapter = new OpenClawAcpSessionAdapter({
      command: 'openclaw-test',
      spawnProcess: vi.fn(() => child as never),
      requestTimeoutMs: 1_000
    })

    await expect(
      adapter.sendWithReceipt(
        { agent: 'openclaw', sessionId: 'agent:main:room-receipt' },
        '只回复 READY'
      )
    ).resolves.toEqual({ turnId: 'openclaw-run-1' })

    await adapter.close()
  })

  it('uses the serialized ACP session turn when no provider runId is emitted', async () => {
    const child = new FakeChild()
    const adapter = new OpenClawAcpSessionAdapter({
      command: 'openclaw-test',
      spawnProcess: vi.fn(() => child as never),
      requestTimeoutMs: 1_000
    })

    await expect(
      adapter.sendWithReceipt(
        { agent: 'openclaw', sessionId: 'agent:main:room-no-receipt' },
        '只回复 READY'
      )
    ).resolves.toEqual({
      turnId: expect.stringMatching(/^openclaw-turn:agent:main:room-no-receipt:/)
    })
    expect(adapter.turnCorrelation).toBe('session')
    expect(adapter.exactSessionTurn).toBe(true)

    await adapter.close()
  })

  it('quarantines an uncertain ACP turn and replaces the bridge before reuse', async () => {
    const rejected = new FakeChild({ promptStopReason: 'provider_error' })
    const recovered = new FakeChild()
    const spawnProcess = vi.fn(
      () => (spawnProcess.mock.calls.length === 1 ? rejected : recovered) as never
    )
    const adapter = new OpenClawAcpSessionAdapter({
      command: 'openclaw-test',
      spawnProcess,
      requestTimeoutMs: 1_000
    })
    const binding = { agent: 'openclaw' as const, sessionId: 'agent:main:quarantine' }

    await expect(adapter.send(binding, '第一轮')).rejects.toThrow('openclaw_turn_unconfirmed')
    await expect(adapter.send(binding, '第二轮')).resolves.toMatchObject({
      turnId: expect.stringMatching(/^openclaw-turn:/)
    })

    expect(spawnProcess).toHaveBeenCalledTimes(2)
    expect(rejected.killed).toBe(true)
    await adapter.close()
  })

  it('does not permit a second prompt while the first ACP request is unresolved', async () => {
    const child = new FakeChild({ deferPrompt: true })
    const adapter = new OpenClawAcpSessionAdapter({
      command: 'openclaw-test',
      spawnProcess: vi.fn(() => child as never),
      requestTimeoutMs: 1_000
    })
    const binding = { agent: 'openclaw' as const, sessionId: 'agent:main:busy' }
    const sending = adapter.send(binding, '第一轮')
    await vi.waitFor(() =>
      expect(child.requests.some((request) => request.method === 'session/prompt')).toBe(true)
    )

    await expect(adapter.send(binding, '第二轮')).rejects.toThrow(
      'OpenClaw session is already processing a turn'
    )
    await adapter.close()
    await expect(sending).rejects.toThrow('openclaw_turn_interrupted')
  })

  it('applies an allowlisted model through Gateway session patch before prompting', async () => {
    const child = new FakeChild()
    const patchSessionModel = vi.fn(async () => undefined)
    const adapter = new OpenClawAcpSessionAdapter({
      command: 'openclaw',
      spawnProcess: vi.fn(() => child as never),
      patchSessionModel,
      requestTimeoutMs: 1_000
    })
    const binding = {
      agent: 'openclaw' as const,
      sessionId: 'agent:main:model-test',
      model: 'agentgateway/agent-gateway-auto'
    }

    await adapter.send(binding, '第一轮')
    await adapter.send(binding, '第二轮')
    await adapter.send({ ...binding, model: 'agentgateway/MiniMax-M3' }, '切换模型后的下一轮')

    expect(patchSessionModel).toHaveBeenCalledTimes(2)
    expect(patchSessionModel).toHaveBeenCalledWith({
      command: 'openclaw',
      argsPrefix: [],
      cwd: process.cwd(),
      sessionKey: binding.sessionId,
      model: binding.model,
      timeoutMs: 1_000
    })
    expect(patchSessionModel).toHaveBeenLastCalledWith({
      command: 'openclaw',
      argsPrefix: [],
      cwd: process.cwd(),
      sessionKey: binding.sessionId,
      model: 'agentgateway/MiniMax-M3',
      timeoutMs: 1_000
    })
    expect(child.requests.map(({ method }) => method)).toEqual([
      'initialize',
      'session/load',
      'session/prompt',
      'session/prompt',
      'session/prompt'
    ])
    await adapter.close()
  })

  it('rebinds only an unmaterialized Studio-created session after strict resume', async () => {
    const strictBridge = new FakeChild({ missingOnResume: true })
    const reboundBridge = new FakeChild()
    const spawnProcess = vi.fn(
      () => (spawnProcess.mock.calls.length === 1 ? strictBridge : reboundBridge) as never
    )
    const adapter = new OpenClawAcpSessionAdapter({
      command: 'openclaw-test',
      spawnProcess,
      requestTimeoutMs: 1_000
    })
    const binding = {
      agent: 'openclaw' as const,
      sessionId: 'agent:main:studio-managed-agent-1',
      cwd: '/workspace'
    }

    await expect(adapter.resume(binding)).resolves.toMatchObject({
      runtimeSessionId: binding.sessionId,
      messages: []
    })

    expect(strictBridge.killed).toBe(true)
    expect(strictBridge.requests.map(({ method }) => method)).toEqual([
      'initialize',
      'session/load'
    ])
    expect(reboundBridge.requests.map(({ method }) => method)).toEqual([
      'initialize',
      'session/new'
    ])
    expect(spawnProcess).toHaveBeenNthCalledWith(
      1,
      expect.any(String),
      expect.arrayContaining(['--require-existing']),
      expect.any(Object)
    )
    expect(spawnProcess).toHaveBeenNthCalledWith(
      2,
      expect.any(String),
      expect.not.arrayContaining(['--require-existing']),
      expect.any(Object)
    )

    await adapter.close()
  })

  it('loads Gateway text history into the reopened Studio conversation', async () => {
    const child = new FakeChild({ replayHistoryOnLoad: true })
    const adapter = new OpenClawAcpSessionAdapter({
      command: 'openclaw-test',
      spawnProcess: vi.fn(() => child as never),
      requestTimeoutMs: 1_000
    })
    const binding = {
      agent: 'openclaw' as const,
      sessionId: 'agent:main:studio-history-canary',
      cwd: '/workspace'
    }

    await expect(adapter.resume(binding)).resolves.toMatchObject({
      runtimeSessionId: binding.sessionId,
      messages: [
        expect.objectContaining({ role: 'user', blocks: [{ type: 'text', text: '历史问题' }] }),
        expect.objectContaining({ role: 'assistant', blocks: [{ type: 'text', text: '历史回答' }] })
      ]
    })
    expect(child.requests.map(({ method }) => method)).toEqual(['initialize', 'session/load'])

    await adapter.close()
  })

  it('does not recreate a missing non-Studio Gateway session', async () => {
    const child = new FakeChild({ missingOnResume: true })
    const spawnProcess = vi.fn(() => child as never)
    const adapter = new OpenClawAcpSessionAdapter({
      command: 'openclaw-test',
      spawnProcess,
      requestTimeoutMs: 1_000
    })

    await expect(
      adapter.resume({
        agent: 'openclaw',
        sessionId: 'agent:main:user-selected-session',
        cwd: '/workspace'
      })
    ).rejects.toThrow('No session found: agent:main:user-selected-session')
    expect(spawnProcess).toHaveBeenCalledOnce()

    await adapter.close()
  })

  it('cancels the active Gateway-backed prompt and emits interrupted', async () => {
    const child = new FakeChild()
    let heldPromptId: string | null = null
    const promptRequest = vi.spyOn(child.stdin, 'write').mockImplementation((value: string) => {
      const frame = JSON.parse(value) as { id: string; method: string }
      child.requests.push({ method: frame.method, params: {} })
      if (frame.method === 'session/prompt') {
        heldPromptId = frame.id
      } else if (frame.method === 'session/cancel') {
        queueMicrotask(() => {
          child.stdout.emit(
            'data',
            `${JSON.stringify({ jsonrpc: '2.0', id: heldPromptId, result: { stopReason: 'cancelled' } })}\n`
          )
        })
      } else {
        queueMicrotask(() => {
          child.stdout.emit(
            'data',
            `${JSON.stringify({ jsonrpc: '2.0', id: frame.id, result: {} })}\n`
          )
        })
      }
      return true
    })
    const adapter = new OpenClawAcpSessionAdapter({
      command: 'openclaw-test',
      spawnProcess: vi.fn(() => child as never),
      requestTimeoutMs: 1_000
    })
    const events: unknown[] = []
    adapter.onEvent((event) => events.push(event))
    const binding = { agent: 'openclaw' as const, sessionId: 'agent:main:abort-canary' }

    const sending = adapter.send(binding, '中断我')
    await vi.waitFor(() =>
      expect(child.requests.some((request) => request.method === 'session/prompt')).toBe(true)
    )
    const cancelWrites = vi.spyOn(child.stdin, 'write')
    await adapter.abort(binding)
    await expect(sending).rejects.toThrow('openclaw_turn_interrupted')

    expect(promptRequest).toHaveBeenCalled()
    expect(child.requests.at(-1)?.method).toBe('session/cancel')
    expect(JSON.parse(String(cancelWrites.mock.calls.at(-1)?.[0])).id).toBeUndefined()
    expect(events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          lifecycle: expect.objectContaining({ state: 'interrupted' })
        })
      ])
    )
    await adapter.close()
  })

  it('propagates an ACP prompt rejection after emitting an interrupted lifecycle', async () => {
    const child = new FakeChild()
    const promptRequest = vi.spyOn(child.stdin, 'write').mockImplementation((value: string) => {
      const frame = JSON.parse(value) as {
        id: string
        method: string
        params: Record<string, unknown>
      }
      child.requests.push({ method: frame.method, params: frame.params })
      queueMicrotask(() => {
        child.stdout.emit(
          'data',
          `${JSON.stringify(
            frame.method === 'session/prompt'
              ? {
                  jsonrpc: '2.0',
                  id: frame.id,
                  error: { message: 'Gateway rejected prompt' }
                }
              : { jsonrpc: '2.0', id: frame.id, result: {} }
          )}\n`
        )
      })
      return true
    })
    const adapter = new OpenClawAcpSessionAdapter({
      command: 'openclaw-test',
      spawnProcess: vi.fn(() => child as never),
      requestTimeoutMs: 1_000
    })
    const events: unknown[] = []
    adapter.onEvent((event) => events.push(event))

    await expect(
      adapter.send({ agent: 'openclaw', sessionId: 'agent:main:rejected' }, 'nope')
    ).rejects.toThrow('Gateway rejected prompt')

    expect(promptRequest).toHaveBeenCalled()
    expect(events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          error: 'Gateway rejected prompt',
          lifecycle: expect.objectContaining({ state: 'interrupted' })
        })
      ])
    )
    await adapter.close()
  })
})

async function createOpenClawSqliteStore(
  stateDir: string,
  sessionKey: string,
  sessionId: string
): Promise<void> {
  writeOpenClawScanStore(join(stateDir, 'state', 'openclaw.sqlite'), {
    sessionId,
    sessionKey
  })
}
