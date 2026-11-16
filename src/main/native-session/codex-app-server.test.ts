import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CodexAppServerAdapter } from './codex-app-server'
import type { NativeSessionSpawn } from './native-session-process'
import type { NativeSessionEvent } from '../../shared/native-session-adapter-types'
import { codexNotificationEvent } from './codex-app-server-protocol'

class FakeChild extends EventEmitter {
  stdout = new PassThrough()
  stderr = new PassThrough()
  killed = false
  readonly writes: Record<string, unknown>[] = []

  constructor(
    private readonly resumeError?: string | (() => string | undefined),
    private readonly threadCwd?: string,
    private readonly turnTerminal?: {
      status: 'completed' | 'failed' | 'interrupted'
      error?: string
    }
  ) {
    super()
    this.stdin.once('finish', () => this.emit('exit', 0))
  }

  stdin = Object.assign(new PassThrough(), {
    write: vi.fn((raw: string) => {
      const frame = JSON.parse(raw) as {
        id?: number
        method?: string
        params?: Record<string, unknown>
      }
      this.writes.push(frame)
      if (frame.id === undefined) {
        return true
      }
      const resumeError =
        frame.method === 'thread/resume'
          ? typeof this.resumeError === 'function'
            ? this.resumeError()
            : this.resumeError
          : undefined
      if (resumeError) {
        queueMicrotask(() =>
          this.stdout.emit(
            'data',
            `${JSON.stringify({ jsonrpc: '2.0', id: frame.id, error: { message: resumeError } })}\n`
          )
        )
        return true
      }
      const result =
        frame.method === 'model/list'
          ? {
              data: [
                { id: 'gpt-6-luna', model: 'gpt-6-luna', displayName: 'Luna', isDefault: true }
              ]
            }
          : frame.method === 'turn/start'
            ? { turn: { id: 'turn-1' } }
            : frame.method === 'thread/start'
              ? { thread: { id: 'thread-created' } }
              : frame.method === 'thread/resume'
                ? { thread: { id: 'thread-1', ...(this.threadCwd ? { cwd: this.threadCwd } : {}) } }
                : frame.method === 'turn/interrupt'
                  ? { turn: { id: 'turn-1', status: 'interrupted' } }
                  : {}
      queueMicrotask(() => {
        const response = `${JSON.stringify({ jsonrpc: '2.0', id: frame.id, result })}\n`
        const terminal =
          frame.method === 'turn/start' && this.turnTerminal
            ? `${JSON.stringify({
                jsonrpc: '2.0',
                method: 'turn/completed',
                params: {
                  threadId: 'thread-1',
                  turn: {
                    id: 'turn-1',
                    status: this.turnTerminal.status,
                    ...(this.turnTerminal.error
                      ? { error: { message: this.turnTerminal.error } }
                      : {})
                  }
                }
              })}\n`
            : ''
        this.stdout.emit('data', `${response}${terminal}`)
      })
      return true
    })
  })

  kill = vi.fn(() => {
    this.killed = true
    this.emit('exit', 0)
    return true
  })
}

describe('CodexAppServerAdapter', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('uses a safe fallback for a malformed provider error instead of object coercion', () => {
    const event = codexNotificationEvent(
      {
        method: 'turn/completed',
        params: { turn: { id: 'turn-1', status: 'failed', error: { message: {} } } }
      },
      { agent: 'codex', sessionId: 'thread-1' },
      'turn-1',
      new Map()
    )
    expect(event?.error).toBe('Codex turn failed')
    expect(event?.lifecycle?.state).toBe('interrupted')
    expect(event?.terminalFailure).toBe(true)
  })

  it('records an identified failed turn even when the provider omits an error body', () => {
    const event = codexNotificationEvent(
      { method: 'turn/completed', params: { turn: { id: 'turn-1', status: 'failed' } } },
      { agent: 'codex', sessionId: 'thread-1' },
      'turn-1',
      new Map()
    )
    expect(event?.error).toBe('Codex turn failed')
    expect(event?.terminalFailure).toBe(true)
  })

  it.each(['', '   '])('normalizes an empty provider failure message %j', (message) => {
    const event = codexNotificationEvent(
      {
        method: 'turn/completed',
        params: { turn: { id: 'turn-1', status: 'failed', error: { message } } }
      },
      { agent: 'codex', sessionId: 'thread-1' },
      'turn-1',
      new Map()
    )
    expect(event?.error).toBe('Codex turn failed')
    expect(event?.terminalFailure).toBe(true)
  })

  it('does not certify a failure without the provider turn identity', () => {
    const event = codexNotificationEvent(
      { method: 'turn/completed', params: { turn: { status: 'failed' } } },
      { agent: 'codex', sessionId: 'thread-1' },
      'turn-1',
      new Map()
    )
    expect(event?.lifecycle?.state).toBe('interrupted')
    expect(event?.terminalFailure).toBeUndefined()
  })

  it('applies the optional read-only policy only to its child process', async () => {
    const child = new FakeChild()
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: FakeChild implements the pipe streams and lifecycle used by CodexAppServerConnection.
    const spawnProcess = vi.fn<NativeSessionSpawn>(() => child as never)
    const adapter = new CodexAppServerAdapter({ spawnProcess, sandboxMode: 'read-only' })
    try {
      const binding = { agent: 'codex', sessionId: 'policy-only-thread' } as const
      await adapter.resume(binding)
      await expect(
        adapter.setSessionControl(binding, 'sandboxMode', 'danger-full-access')
      ).rejects.toThrow('unsupported')
      await expect(adapter.setSessionControl(binding, 'approvalPolicy', 'never')).rejects.toThrow(
        'unsupported'
      )
      // Compaction overrides follow (codex-compact-settings.test.ts).
      expect(spawnProcess.mock.calls[0]?.[1]?.slice(0, 6)).toEqual([
        'app-server',
        '--stdio',
        '-c',
        'sandbox_mode="read-only"',
        '-c',
        'approval_policy="on-request"'
      ])
      expect(child.writes.some((frame) => frame.method === 'turn/start')).toBe(false)
    } finally {
      await adapter.close()
    }
  })

  it('persists the first-turn boundary before app-server accepts a turn', async () => {
    const child = new FakeChild()
    const events: string[] = []
    const originalWrite = child.stdin.write
    child.stdin.write = vi.fn((raw: string) => {
      const frame: unknown = JSON.parse(raw)
      if (
        typeof frame === 'object' &&
        frame !== null &&
        'method' in frame &&
        frame.method === 'turn/start'
      ) {
        events.push('turn/start')
      }
      return originalWrite(raw)
    })
    const adapter = new CodexAppServerAdapter({
      spawnProcess: vi.fn(() => child as never),
      beforeTurnStart: () => events.push('dispatching'),
      afterTurnAccepted: () => events.push('durable')
    })
    try {
      const binding = { agent: 'codex', sessionId: 'thread-1' } as const
      await adapter.resume(binding)
      await adapter.send(binding, 'first turn')
      expect(events).toEqual(['dispatching', 'turn/start', 'durable'])
    } finally {
      await adapter.close()
    }
  })

  it('reports the running native home, not a later parent environment', async () => {
    vi.stubEnv('CODEX_HOME', '/tmp/codex-owner-a')
    const spawnProcess = vi.fn(() => new FakeChild() as never)
    const adapter = new CodexAppServerAdapter({ spawnProcess })
    const binding = { agent: 'codex', sessionId: 'thread-1' } as const
    try {
      expect(adapter.getNativeSessionOwner(binding)).toEqual({
        provider: 'codex',
        home: '/tmp/codex-owner-a',
        profile: null
      })
      expect(spawnProcess).not.toHaveBeenCalled()
      await adapter.resume(binding)
      vi.stubEnv('CODEX_HOME', '/tmp/codex-owner-b')
      expect(adapter.getNativeSessionOwner(binding)?.home).toBe('/tmp/codex-owner-a')
      expect(spawnProcess).toHaveBeenCalledWith(
        expect.any(String),
        expect.any(Array),
        expect.objectContaining({
          env: expect.objectContaining({ CODEX_HOME: '/tmp/codex-owner-a' })
        })
      )
      await adapter.close()
      expect(adapter.getNativeSessionOwner(binding)?.home).toBe('/tmp/codex-owner-b')
      expect(adapter.getNativeSessionOwner({ agent: 'hermes', sessionId: 'x' })).toBeNull()
    } finally {
      await adapter.close()
    }
  })

  const resumed = { threadId: 'thread-1', cwd: '/tmp/project', excludeTurns: true }
  const modelCases = [
    { label: 'explicit', model: 'codex-selected-model', params: { model: 'codex-selected-model' } },
    { label: 'undefined', model: undefined, params: {} },
    { label: 'null', model: null, params: {} },
    { label: 'empty', model: '', params: {} }
  ]

  it.each(modelCases)(
    'uses only the $label binding model for thread/start without cwd',
    async ({ model, params }) => {
      const child = new FakeChild()
      const adapter = new CodexAppServerAdapter({ spawnProcess: vi.fn(() => child as never) })
      try {
        await expect(
          adapter.createSession({ agent: 'codex', sessionId: '', model })
        ).resolves.toEqual({ runtimeSessionId: 'thread-created' })
        expect(child.writes.at(-1)).toMatchObject({ method: 'thread/start' })
        expect(child.writes.at(-1)?.params).toEqual(params)
      } finally {
        await adapter.close()
      }
    }
  )

  it.each(modelCases)(
    'uses only the $label binding model for resume and turn/start',
    async ({ model, params }) => {
      const child = new FakeChild()
      const adapter = new CodexAppServerAdapter({ spawnProcess: vi.fn(() => child as never) })
      const binding = { agent: 'codex' as const, sessionId: 'thread-1', cwd: '/tmp/project', model }
      try {
        await adapter.resume(binding)
        await adapter.send(binding, 'hello')
        expect(child.writes.map((frame) => frame.method)).toEqual([
          'initialize',
          'initialized',
          'thread/resume',
          'turn/start'
        ])
        expect(child.writes.find((frame) => frame.method === 'thread/resume')?.params).toEqual({
          ...resumed,
          ...params
        })
        expect(child.writes.at(-1)?.params).toEqual({
          threadId: 'thread-1',
          cwd: '/tmp/project',
          approvalsReviewer: 'auto_review',
          input: [{ type: 'text', text: 'hello', text_elements: [] }],
          ...params
        })
      } finally {
        await adapter.close()
      }
    }
  )

  it.each(modelCases)(
    'preserves read-only access and the $label model when reacquiring the writer',
    async ({ model, params }) => {
      const resumeError = vi
        .fn<() => string | undefined>()
        .mockReturnValueOnce('thread thread-1 already has an active writer')
        .mockReturnValueOnce('thread thread-1 already has an active writer')
        .mockReturnValue(undefined)
      const child = new FakeChild(resumeError)
      const adapter = new CodexAppServerAdapter({ spawnProcess: vi.fn(() => child as never) })
      const binding = { agent: 'codex' as const, sessionId: 'thread-1', cwd: '/tmp/project', model }
      try {
        await expect(adapter.resume(binding)).resolves.toEqual({
          runtimeSessionId: 'thread-1',
          messages: []
        })
        await adapter.resume(binding)
        expect(child.writes.map((frame) => frame.method)).toEqual([
          'initialize',
          'initialized',
          'thread/resume',
          'thread/read'
        ])
        expect(child.writes.at(-1)?.params).toEqual({ threadId: 'thread-1', includeTurns: false })

        await expect(adapter.send(binding, 'blocked')).rejects.toMatchObject({
          name: 'CodexActiveWriterError'
        })
        expect(child.writes.map((frame) => frame.method)).not.toContain('turn/start')
        await adapter.send(binding, 'hello')
        await adapter.send(binding, 'again')
        expect(child.writes.map((frame) => frame.method)).toEqual([
          'initialize',
          'initialized',
          'thread/resume',
          'thread/read',
          'thread/resume',
          'thread/resume',
          'turn/start',
          'turn/start'
        ])
        const resumes = child.writes.filter((frame) => frame.method === 'thread/resume')
        expect(resumes).toHaveLength(3)
        for (const frame of resumes) {
          expect(frame.params).toEqual({ ...resumed, ...params })
        }
        expect(
          child.writes.filter((frame) => frame.method === 'turn/start').map((frame) => frame.params)
        ).toEqual([
          {
            threadId: 'thread-1',
            cwd: '/tmp/project',
            approvalsReviewer: 'auto_review',
            input: [{ type: 'text', text: 'hello', text_elements: [] }],
            ...params
          },
          {
            threadId: 'thread-1',
            cwd: '/tmp/project',
            approvalsReviewer: 'auto_review',
            input: [{ type: 'text', text: 'again', text_elements: [] }],
            ...params
          }
        ])
      } finally {
        await adapter.close()
      }
    }
  )

  it('uses the current turn binding model even when the created thread is already resumed', async () => {
    const child = new FakeChild()
    const adapter = new CodexAppServerAdapter({ spawnProcess: vi.fn(() => child as never) })
    try {
      const created = await adapter.createSession({
        agent: 'codex',
        sessionId: '',
        model: 'creation-model'
      })
      const binding = { agent: 'codex' as const, sessionId: created.runtimeSessionId }
      await adapter.send({ ...binding, model: 'turn-model' }, 'hello')
      expect(child.writes.at(-1)?.params).toEqual({
        threadId: 'thread-created',
        model: 'turn-model',
        approvalsReviewer: 'auto_review',
        input: [{ type: 'text', text: 'hello', text_elements: [] }]
      })
      await adapter.send({ ...binding, model: null }, 'again')
      expect(child.writes.at(-1)?.params).toEqual({
        threadId: 'thread-created',
        approvalsReviewer: 'auto_review',
        input: [{ type: 'text', text: 'again', text_elements: [] }]
      })
      expect(child.writes.map((frame) => frame.method)).not.toContain('thread/resume')
    } finally {
      await adapter.close()
    }
  })

  it('creates a durable thread through the official app-server thread/start method', async () => {
    const child = new FakeChild()
    const adapter = new CodexAppServerAdapter({ spawnProcess: vi.fn(() => child as never) })

    await expect(
      adapter.createSession!({ agent: 'codex', sessionId: '', cwd: '/tmp/project' })
    ).resolves.toEqual({ runtimeSessionId: 'thread-created' })
    expect(child.writes.map((frame) => frame.method)).toEqual([
      'initialize',
      'initialized',
      'thread/start'
    ])
    expect(child.writes.at(-1)?.params).toEqual({ cwd: '/tmp/project' })
    await adapter.close()
  })

  it('initializes once, resumes a durable thread, streams a turn, and interrupts it', async () => {
    const child = new FakeChild()
    const adapter = new CodexAppServerAdapter({
      command: 'codex-test',
      spawnProcess: vi.fn(() => child as never)
    })
    const events: unknown[] = []
    adapter.onEvent((event) => events.push(event))

    await adapter.resume({ agent: 'codex', sessionId: 'thread-1', cwd: '/tmp/project' })
    await adapter.resume({ agent: 'codex', sessionId: 'thread-1', cwd: '/tmp/project' })
    await adapter.send({ agent: 'codex', sessionId: 'thread-1', cwd: '/tmp/project' }, '只回复 OK')

    expect(child.writes.map((frame) => frame.method)).toEqual([
      'initialize',
      'initialized',
      'thread/resume',
      'turn/start'
    ])
    expect(events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ lifecycle: expect.objectContaining({ state: 'working' }) })
      ])
    )

    child.stdout.emit(
      'data',
      `${JSON.stringify({
        jsonrpc: '2.0',
        method: 'item/agentMessage/delta',
        params: {
          threadId: 'thread-1',
          turnId: 'turn-1',
          itemId: 'item-1',
          delta: 'OK'
        }
      })}\n`
    )
    child.stdout.emit(
      'data',
      `${JSON.stringify({
        jsonrpc: '2.0',
        method: 'turn/completed',
        params: { threadId: 'thread-1', turn: { id: 'turn-1', status: 'completed' } }
      })}\n`
    )
    expect(events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          message: expect.objectContaining({
            id: 'item-1',
            turnId: 'turn-1',
            blocks: [{ type: 'text', text: 'OK' }]
          })
        }),
        expect.objectContaining({ lifecycle: expect.objectContaining({ state: 'completed' }) })
      ])
    )

    expect(child.writes.find((frame) => frame.method === 'turn/start')?.params).toEqual({
      threadId: 'thread-1',
      approvalsReviewer: 'auto_review',
      input: [{ type: 'text', text: '只回复 OK', text_elements: [] }],
      cwd: '/tmp/project'
    })

    await adapter.send({ agent: 'codex', sessionId: 'thread-1' }, '再次确认')
    await adapter.abort({ agent: 'codex', sessionId: 'thread-1' })
    expect(child.writes.map((frame) => frame.method)).toContain('turn/interrupt')
    await adapter.close()
    expect(child.stdin.writableEnded).toBe(true)
  })

  it('waits for the exact terminal notification before resolving a receipt', async () => {
    const child = new FakeChild(undefined, undefined, { status: 'completed' })
    const adapter = new CodexAppServerAdapter({ spawnProcess: vi.fn(() => child as never) })
    const beforeSend = vi.fn(() => {
      expect(child.writes.some((frame) => frame.method === 'turn/start')).toBe(false)
    })

    await expect(
      adapter.sendWithReceipt(
        { agent: 'codex', sessionId: 'thread-1' },
        'create the requested artifact',
        { beforeSend }
      )
    ).resolves.toEqual({ turnId: 'turn-1' })
    expect(beforeSend).toHaveBeenCalledTimes(1)
    await adapter.close()
  })

  it.each([
    ['failed', 'provider failed', 'provider failed'],
    ['interrupted', undefined, 'Codex turn was interrupted before completion']
  ] as const)(
    'rejects a %s terminal turn instead of issuing a receipt',
    async (status, error, message) => {
      const child = new FakeChild(undefined, undefined, { status, error })
      const adapter = new CodexAppServerAdapter({ spawnProcess: vi.fn(() => child as never) })

      await expect(
        adapter.sendWithReceipt({ agent: 'codex', sessionId: 'thread-1' }, 'run')
      ).rejects.toThrow(message)
      await adapter.close()
    }
  )

  it('rejects a pending receipt when the app-server closes', async () => {
    const child = new FakeChild()
    const adapter = new CodexAppServerAdapter({ spawnProcess: vi.fn(() => child as never) })
    const receipt = adapter.sendWithReceipt({ agent: 'codex', sessionId: 'thread-1' }, 'run')
    await vi.waitFor(() => {
      expect(child.writes.some((frame) => frame.method === 'turn/start')).toBe(true)
    })

    await adapter.close()
    await expect(receipt).rejects.toThrow('Codex app-server closed')
  })

  it('falls back to official read-only thread access without stealing the writer lock', async () => {
    const child = new FakeChild('thread thread-1 already has an active writer')
    const adapter = new CodexAppServerAdapter({ spawnProcess: vi.fn(() => child as never) })

    await expect(adapter.resume({ agent: 'codex', sessionId: 'thread-1' })).resolves.toEqual({
      runtimeSessionId: 'thread-1',
      messages: []
    })
    expect(child.writes.map((frame) => frame.method)).toEqual([
      'initialize',
      'initialized',
      'thread/resume',
      'thread/read'
    ])
    await expect(adapter.send({ agent: 'codex', sessionId: 'thread-1' }, 'hello')).rejects.toThrow(
      '该 Codex 会话正在 Codex App 或另一个进程中使用。请先关闭原会话后重试；Agent Studio 不会强行抢占写入锁。'
    )
    expect(child.writes.map((frame) => frame.method)).not.toContain('turn/start')
    await adapter.close()
  })

  it('views an archived thread read-only and unarchives it only to send new work', async () => {
    const child = new FakeChild(
      vi
        .fn()
        .mockReturnValueOnce(
          'codex app-server thread/resume failed: session thread-1 is archived. Run `codex unarchive thread-1` to unarchive it first.'
        )
        .mockReturnValue(undefined)
    )
    const adapter = new CodexAppServerAdapter({ spawnProcess: vi.fn(() => child as never) })

    await adapter.resume({ agent: 'codex', sessionId: 'thread-1' })
    expect(child.writes.map((frame) => frame.method)).toEqual([
      'initialize',
      'initialized',
      'thread/resume',
      'thread/read'
    ])

    await expect(
      adapter.send({ agent: 'codex', sessionId: 'thread-1' }, 'hello')
    ).resolves.toMatchObject({ turnId: 'turn-1' })
    const methods = child.writes.map((frame) => frame.method)
    expect(methods.slice(4, 7)).toEqual(['thread/unarchive', 'thread/resume', 'turn/start'])
    await adapter.close()
  })

  it('declines an approval request instead of leaving the app-server turn hanging', async () => {
    const child = new FakeChild()
    const adapter = new CodexAppServerAdapter({ spawnProcess: vi.fn(() => child as never) })
    await adapter.resume({ agent: 'codex', sessionId: 'thread-1' })
    child.stdout.emit(
      'data',
      `${JSON.stringify({
        jsonrpc: '2.0',
        id: 99,
        method: 'item/toolCall/requestApproval',
        params: { threadId: 'thread-1' }
      })}\n`
    )
    expect(child.writes.at(-1)).toEqual({
      id: 99,
      result: { decision: 'decline' }
    })
    await adapter.close()
  })

  it.each(['accept', 'decline'] as const)(
    'keeps the turn active after a native approval %s response',
    async (decision) => {
      const child = new FakeChild()
      const adapter = new CodexAppServerAdapter({ spawnProcess: vi.fn(() => child as never) })
      const binding = { agent: 'codex', sessionId: 'thread-1' } as const
      const events: unknown[] = []
      adapter.onEvent((event) => events.push(event))
      try {
        await adapter.getSessionControls(binding)
        await adapter.send(binding, 'approval fixture')
        child.stdout.emit(
          'data',
          `${JSON.stringify({
            jsonrpc: '2.0',
            id: 77,
            method: 'item/commandExecution/requestApproval',
            params: {
              threadId: binding.sessionId,
              turnId: 'turn-1',
              command: 'printf fixture',
              availableDecisions: ['accept', 'decline']
            }
          })}\n`
        )

        await vi.waitFor(() =>
          expect(events).toEqual(
            expect.arrayContaining([
              expect.objectContaining({ controlsChanged: true, awaitingApproval: true })
            ])
          )
        )
        const approval = (await adapter.getSessionControls(binding)).approvals[0]!
        await adapter.respondSessionApproval(binding, approval.id, decision)
        await vi.waitFor(() =>
          expect(child.writes.find((frame) => frame.id === 77)?.result).toEqual({ decision })
        )
        expect(events).not.toEqual(
          expect.arrayContaining([
            expect.objectContaining({ lifecycle: expect.objectContaining({ state: 'completed' }) })
          ])
        )
      } finally {
        await adapter.close()
      }
    }
  )

  it('interrupts active turns when the app-server exits unexpectedly', async () => {
    const child = new FakeChild()
    const adapter = new CodexAppServerAdapter({ spawnProcess: vi.fn(() => child as never) })
    const events: unknown[] = []
    adapter.onEvent((event) => events.push(event))

    await adapter.send({ agent: 'codex', sessionId: 'thread-2' }, '只回复 OK')
    child.emit('exit', 1, 'SIGTERM')

    expect(events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          binding: { agent: 'codex', sessionId: 'thread-2' },
          error: expect.stringMatching(/codex app-server (exited|connection ended)/i),
          lifecycle: expect.objectContaining({ state: 'interrupted', turnId: 'turn-1' })
        })
      ])
    )
    await adapter.close()
  })

  it('emits content-addressed artifact refs for completed Codex file changes', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'agent-studio-codex-event-'))
    const artifactPath = join(cwd, 'artifact.json')
    writeFileSync(artifactPath, '{"artifact":true}\n')
    const child = new FakeChild(undefined, cwd)
    const adapter = new CodexAppServerAdapter({
      command: 'codex-test',
      spawnProcess: vi.fn(() => child as never)
    })
    const events: unknown[] = []
    adapter.onEvent((event) => events.push(event))

    try {
      await adapter.resume({ agent: 'codex', sessionId: 'thread-artifact' })
      await adapter.resume({ agent: 'codex', sessionId: 'thread-artifact' })
      child.stdout.emit(
        'data',
        `${JSON.stringify({
          jsonrpc: '2.0',
          method: 'item/completed',
          params: {
            threadId: 'thread-artifact',
            turnId: 'turn-artifact',
            completedAtMs: Date.now(),
            item: {
              type: 'fileChange',
              id: 'patch-artifact',
              status: 'completed',
              changes: [
                {
                  path: 'artifact.json',
                  kind: { type: 'add' },
                  diff: '+artifact'
                }
              ]
            }
          }
        })}\n`
      )

      expect(events).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            binding: expect.objectContaining({
              agent: 'codex',
              sessionId: 'thread-artifact',
              cwd
            }),
            artifactRefs: [
              expect.objectContaining({
                kind: 'studio_file',
                uri: pathToFileURL(realpathSync(artifactPath)).href,
                mediaType: 'application/json',
                sha256: expect.stringMatching(/^sha256:[a-f0-9]{64}$/)
              })
            ],
            lifecycle: expect.objectContaining({ state: 'working', turnId: 'turn-artifact' })
          })
        ])
      )
    } finally {
      await adapter.close()
      rmSync(cwd, { force: true, recursive: true })
    }
  })

  it('streams a reasoning summary without ending the connection', async () => {
    const child = new FakeChild()
    const adapter = new CodexAppServerAdapter({
      command: 'codex-test',
      spawnProcess: vi.fn(() => child as never)
    })
    const events: NativeSessionEvent[] = []
    adapter.onEvent((event) => events.push(event))

    try {
      await adapter.resume({ agent: 'codex', sessionId: 'thread-reasoning' })
      child.stdout.emit(
        'data',
        `${JSON.stringify({
          jsonrpc: '2.0',
          method: 'item/completed',
          params: {
            threadId: 'thread-reasoning',
            turnId: 'turn-reasoning',
            item: { type: 'reasoning', id: 'reasoning-1', summary: ['Considering tool outputs'] }
          }
        })}\n`
      )

      expect(events).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            message: expect.objectContaining({
              role: 'reasoning',
              blocks: [{ type: 'text', text: 'Considering tool outputs' }]
            })
          })
        ])
      )
      expect(events.filter((event) => event.error)).toEqual([])
    } finally {
      await adapter.close()
    }
  })
})

it('applies selected permissions at the native turn boundary without claiming resume applied them', async () => {
  const child = new FakeChild()
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: FakeChild implements the pipe streams and lifecycle used by CodexAppServerConnection.
  const spawnProcess = vi.fn<NativeSessionSpawn>(() => child as never)
  const adapter = new CodexAppServerAdapter({ spawnProcess })
  const binding = { agent: 'codex', sessionId: 'permission-turn' } as const
  try {
    await adapter.getSessionControls(binding)
    const selected = await adapter.setSessionControl(binding, 'approvalPolicy', 'untrusted')
    await adapter.setSessionControl(binding, 'sandboxMode', 'read-only')
    expect(selected.options.find((option) => option.id === 'approvalPolicy')?.valueSource).toBe(
      'dispatched'
    )
    expect(child.writes.filter((frame) => frame.method === 'thread/resume')).toHaveLength(1)
    await adapter.send(binding, 'permission fixture')
    expect(child.writes.find((frame) => frame.method === 'turn/start')?.params).toMatchObject({
      threadId: 'permission-turn',
      approvalPolicy: 'untrusted',
      sandboxPolicy: { type: 'readOnly' }
    })
  } finally {
    await adapter.close()
  }
})

it('selects a model for a new thread before its first turn is persisted', async () => {
  const child = new FakeChild('no rollout found for thread id thread-created')
  const adapter = new CodexAppServerAdapter({ spawnProcess: vi.fn(() => child as never) })
  try {
    const created = await adapter.createSession({ agent: 'codex', sessionId: '' })
    const binding = { agent: 'codex', sessionId: created.runtimeSessionId } as const
    await adapter.getSessionControls(binding)

    await expect(adapter.setSessionControl(binding, 'model', 'gpt-6-luna')).resolves.toBeDefined()
    expect(child.writes.filter((frame) => frame.method === 'thread/resume')).toHaveLength(0)

    await adapter.send(binding, 'first turn')
    expect(child.writes.find((frame) => frame.method === 'turn/start')?.params).toMatchObject({
      threadId: 'thread-created',
      model: 'gpt-6-luna'
    })
  } finally {
    await adapter.close()
  }
})

it.each([
  { label: 'resume', resumeError: undefined, methods: ['thread/resume'] },
  {
    label: 'read fallback',
    resumeError: 'thread thread-1 already has an active writer',
    methods: ['thread/resume', 'thread/read']
  }
])('keeps the current model unknown when $label reports no model', async (testCase) => {
  const child = new FakeChild(testCase.resumeError)
  const adapter = new CodexAppServerAdapter({ spawnProcess: vi.fn(() => child as never) })
  try {
    const snapshot = await adapter.getSessionControls({ agent: 'codex', sessionId: 'thread-1' })
    expect(snapshot.options.find((option) => option.id === 'model')).toMatchObject({
      valueSource: 'unknown',
      kind: { type: 'select', currentValue: undefined }
    })
    expect(
      child.writes
        .filter((frame) => testCase.methods.includes(String(frame.method)))
        .map((frame) => frame.method)
    ).toEqual(testCase.methods)
  } finally {
    await adapter.close()
  }
})
