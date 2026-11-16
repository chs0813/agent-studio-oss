import { EventEmitter } from 'node:events'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { HermesGatewayAdapter } from './hermes-gateway'
import * as receipts from './hermes-durable-receipt'

class FakeChild extends EventEmitter {
  stdout = new EventEmitter()
  stderr = new EventEmitter()
  killed = false
  kill = vi.fn(() => {
    this.killed = true
  })
}

class FakeSocket extends EventEmitter {
  readyState = 0
  sent: Record<string, unknown>[] = []

  send(raw: string): void {
    const frame = JSON.parse(raw) as { id: number; method: string; params: Record<string, unknown> }
    this.sent.push(frame)
    if (frame.method === 'session.active_list') {
      queueMicrotask(() =>
        this.emit(
          'message',
          JSON.stringify({
            id: frame.id,
            result: {
              sessions: [{ id: 'runtime-1', session_key: 'stored-1', status: 'idle' }]
            }
          })
        )
      )
      return
    }
    if (frame.method === 'session.create') {
      queueMicrotask(() =>
        this.emit(
          'message',
          JSON.stringify({
            id: frame.id,
            result: { session_id: 'runtime-created', stored_session_id: 'stored-created' }
          })
        )
      )
      return
    }
    if (frame.method === 'session.resume') {
      queueMicrotask(() =>
        this.emit(
          'message',
          JSON.stringify({
            id: frame.id,
            result: {
              session_id: 'runtime-1',
              messages: [
                { id: 'history-user', role: 'user', content: '历史问题' },
                {
                  id: 'history-assistant',
                  role: 'assistant',
                  content: [{ type: 'text', text: '历史回答' }]
                }
              ]
            }
          })
        )
      )
      return
    }
    if (frame.method === 'session.context_breakdown') {
      queueMicrotask(() =>
        this.emit(
          'message',
          JSON.stringify({
            id: frame.id,
            result: {
              context_used: 18_000,
              context_max: 131_072,
              context_estimated: true
            }
          })
        )
      )
      return
    }
    if (frame.method === 'prompt.submit') {
      queueMicrotask(() => {
        this.emit('message', JSON.stringify({ id: frame.id, result: { accepted: true } }))
        this.emit(
          'message',
          JSON.stringify({
            method: 'event',
            params: { type: 'message.delta', session_id: 'runtime-1', payload: { text: '收到' } }
          })
        )
        this.emit(
          'message',
          JSON.stringify({
            method: 'event',
            params: {
              type: 'message.complete',
              session_id: 'runtime-1',
              payload: {
                text: '收到',
                usage: {
                  context_used: 20_000,
                  context_max: 131_072,
                  context_estimated: false
                }
              }
            }
          })
        )
      })
      return
    }
    queueMicrotask(() =>
      this.emit('message', JSON.stringify({ id: frame.id, result: { output: 'ok' } }))
    )
  }

  close(): void {
    this.emit('close')
  }
}

describe('HermesGatewayAdapter', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it('verifies an original receipt through lazy resume without starting a recovery turn', async () => {
    const child = new FakeChild()
    const socket = new FakeSocket()
    const adapter = new HermesGatewayAdapter({
      spawnProcess: () => {
        queueMicrotask(() => child.stdout.emit('data', 'HERMES_BACKEND_READY port=43123\n'))
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The fake supplies stdout, stderr, kill and the supervision events used by this adapter test.
        return child as never
      },
      createSocket: () => {
        socket.readyState = 1
        queueMicrotask(() => socket.emit('open'))
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The fake implements send, close, readyState and the transport/RPC events consumed by this adapter.
        return socket as never
      }
    })
    const read = vi.spyOn(receipts, 'readHermesDurableReceipt').mockReturnValue({
      userRowId: 1,
      assistantRowId: 2,
      text: 'original reply'
    })
    try {
      expect(
        await adapter.verifyDurableTurn(
          { agent: 'hermes', sessionId: 'stored-1' },
          'hermes-receipt:original',
          'original prompt'
        )
      ).toEqual({ reply: 'original reply', messageId: '2' })
      expect(socket.sent.filter((frame) => frame.method === 'session.resume')).toEqual([
        expect.objectContaining({
          params: expect.objectContaining({ session_id: 'stored-1', lazy: true })
        })
      ])
      expect(
        socket.sent.some(
          (frame) => frame.method === 'prompt.submit' || frame.method === 'session.create'
        )
      ).toBe(false)
      expect(read).toHaveBeenCalledWith(
        expect.any(String),
        'stored-1',
        '[Studio message reference: hermes-receipt:original; metadata only, do not echo.]\n\noriginal prompt',
        'historical',
        undefined
      )
    } finally {
      await adapter.close()
    }
  })

  it.each([false, true])(
    'keeps native owner and receipt root tied to the spawned Hermes profile (explicit home: %s)',
    async (explicitHome) => {
      vi.stubEnv('HERMES_HOME', '/tmp/hermes-owner-a')
      const child = new FakeChild()
      const socket = new FakeSocket()
      const spawnProcess = vi.fn(() => {
        queueMicrotask(() => child.stdout.emit('data', 'HERMES_BACKEND_READY port=43123\n'))
        return child as never
      })
      const adapter = new HermesGatewayAdapter({
        profile: 'research',
        hermesHome: explicitHome ? '/tmp/hermes-owner-a' : undefined,
        spawnProcess,
        createSocket: () => {
          socket.readyState = 1
          queueMicrotask(() => socket.emit('open'))
          return socket as never
        }
      })
      const binding = {
        agent: 'hermes',
        sessionId: 'stored-1',
        agentInstanceId: 'research'
      } as const
      try {
        expect(adapter.getNativeSessionOwner(binding)).toEqual({
          provider: 'hermes',
          home: '/tmp/hermes-owner-a',
          profile: 'research'
        })
        expect(spawnProcess).not.toHaveBeenCalled()
        await adapter.resume(binding)
        vi.stubEnv('HERMES_HOME', '/tmp/hermes-owner-b')
        expect(adapter.getNativeSessionOwner(binding)?.home).toBe('/tmp/hermes-owner-a')
        const read = vi.spyOn(receipts, 'readHermesDurableReceipt').mockReturnValue(null)
        await expect(adapter.sendWithReceipt(binding, 'test')).rejects.toThrow(
          'hermes_receipt_not_accepted'
        )
        expect(read).toHaveBeenCalledWith(
          '/tmp/hermes-owner-a/profiles/research/state.db',
          'stored-1',
          expect.any(String),
          undefined,
          undefined
        )
        expect(spawnProcess).toHaveBeenCalledWith(
          expect.any(String),
          expect.any(Array),
          expect.objectContaining({
            env: expect.objectContaining({ HERMES_HOME: '/tmp/hermes-owner-a' })
          })
        )
        expect(adapter.getNativeSessionOwner({ ...binding, agentInstanceId: 'other' })).toBeNull()
        await adapter.close()
        expect(adapter.getNativeSessionOwner(binding)?.home).toBe(
          explicitHome ? '/tmp/hermes-owner-a' : '/tmp/hermes-owner-b'
        )
      } finally {
        await adapter.close()
      }
    }
  )

  it.each([null, 'muse'])(
    'creates a durable Hermes session locator in profile %s',
    async (profile) => {
      const child = new FakeChild()
      const socket = new FakeSocket()
      const adapter = new HermesGatewayAdapter({
        hermesHome: '/tmp/studio-hermes',
        ...(profile ? { profile } : {}),
        spawnProcess: vi.fn(() => {
          queueMicrotask(() => child.stdout.emit('data', 'HERMES_BACKEND_READY port=43123\n'))
          return child as never
        }),
        createSocket: vi.fn(() => {
          socket.readyState = 1
          queueMicrotask(() => socket.emit('open'))
          return socket as never
        }),
        portTimeoutMs: 1000
      })

      await expect(
        adapter.createSession!({
          agent: 'hermes',
          sessionId: '',
          cwd: '/tmp/project',
          model: 'agent-gateway-auto'
        })
      ).resolves.toEqual({
        runtimeSessionId: 'runtime-created',
        providerSessionId: 'stored-created',
        transcriptPath: profile
          ? join('/tmp/studio-hermes', 'profiles', 'muse', 'sessions', 'stored-created.json')
          : join('/tmp/studio-hermes', 'sessions', 'stored-created.json'),
        messages: []
      })
      expect(socket.sent.find(({ method }) => method === 'session.create')).toMatchObject({
        method: 'session.create',
        params: {
          cwd: '/tmp/project',
          cwd_explicit: true,
          source: 'desktop',
          model: 'agent-gateway-auto'
        }
      })
      await adapter.close()
    }
  )

  it('keeps one supervised gateway and resumes the durable session before sending', async () => {
    const child = new FakeChild()
    const socket = new FakeSocket()
    const spawnProcess = vi.fn(() => {
      queueMicrotask(() => child.stdout.emit('data', 'HERMES_BACKEND_READY port=43123\n'))
      return child as never
    })
    const createSocket = vi.fn(() => {
      socket.readyState = 1
      queueMicrotask(() => socket.emit('open'))
      return socket as never
    })
    const adapter = new HermesGatewayAdapter({ spawnProcess, createSocket, portTimeoutMs: 1000 })
    const events: unknown[] = []
    adapter.onEvent((event) => events.push(event))

    const resumed = await adapter.resume({ agent: 'hermes', sessionId: 'stored-1' })
    expect(resumed.runtimeSessionId).toBe('runtime-1')
    expect(adapter.getContext({ agent: 'hermes', sessionId: 'stored-1' })).toMatchObject({
      contextUsage: { usedTokens: 18_000, providerExact: false }
    })
    expect(resumed.messages.map((item) => item.blocks[0])).toEqual([
      { type: 'text', text: '历史问题' },
      { type: 'text', text: '历史回答' }
    ])

    const warmResumed = await adapter.resume({ agent: 'hermes', sessionId: 'stored-1' })
    expect(warmResumed.messages).toBe(resumed.messages)
    expect(socket.sent.filter((frame) => frame.method === 'session.resume')).toHaveLength(1)
    expect(socket.sent.find((frame) => frame.method === 'session.resume')?.params).toMatchObject({
      defer_history: true,
      omit_messages: true
    })

    await adapter.send({ agent: 'hermes', sessionId: 'stored-1' }, '你好')
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(adapter.getContext({ agent: 'hermes', sessionId: 'stored-1' })).toMatchObject({
      contextUsage: { usedTokens: 20_000, providerExact: true }
    })
    await adapter.send({ agent: 'hermes', sessionId: 'stored-1' }, '再次确认')

    expect(spawnProcess).toHaveBeenCalledTimes(1)
    expect(createSocket).toHaveBeenCalledTimes(1)
    expect(socket.sent.map((frame) => frame.method)).toEqual([
      'client.capabilities',
      'session.resume',
      'session.context_breakdown',
      'prompt.submit',
      'prompt.submit'
    ])
    expect(events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ message: expect.objectContaining({ role: 'user' }) }),
        expect.objectContaining({ message: expect.objectContaining({ role: 'assistant' }) }),
        expect.objectContaining({ lifecycle: expect.objectContaining({ state: 'completed' }) })
      ])
    )

    await adapter.close()
    expect(child.kill).toHaveBeenCalledWith('SIGTERM')
  })

  it('switches an existing Hermes session model through slash.exec before the prompt', async () => {
    const child = new FakeChild()
    const socket = new FakeSocket()
    const adapter = new HermesGatewayAdapter({
      spawnProcess: vi.fn(() => {
        queueMicrotask(() => child.stdout.emit('data', 'HERMES_BACKEND_READY port=43123\n'))
        return child as never
      }),
      createSocket: vi.fn(() => {
        socket.readyState = 1
        queueMicrotask(() => socket.emit('open'))
        return socket as never
      }),
      portTimeoutMs: 1000
    })

    const binding = {
      agent: 'hermes' as const,
      sessionId: 'stored-1',
      model: 'MiniMax-M3'
    }
    await adapter.send(binding, '第一轮')
    await new Promise((resolve) => setTimeout(resolve, 0))
    await adapter.send({ ...binding, model: 'agnes-2.0-flash' }, '切换模型后的下一轮')

    expect(socket.sent.map(({ method }) => method)).toEqual([
      'client.capabilities',
      'session.resume',
      'session.context_breakdown',
      'slash.exec',
      'prompt.submit',
      'slash.exec',
      'prompt.submit'
    ])
    expect(socket.sent[3]).toMatchObject({
      params: { session_id: 'runtime-1', command: '/model MiniMax-M3' }
    })
    expect(socket.sent[5]).toMatchObject({
      params: { session_id: 'runtime-1', command: '/model agnes-2.0-flash' }
    })
    await adapter.close()
  })
})
