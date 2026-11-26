import { PassThrough } from 'node:stream'
import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { NativeChatContextUsage } from '../../shared/native-chat-context-usage'
import { describe, expect, it, vi } from 'vitest'
import {
  NativeCliSessionAdapter,
  nativeCliArgsForTests,
  nativeCliCreateArgsForTests
} from './native-cli-session'
import { nativeCliArgs } from './native-cli-session-args'
import { decodeClaudeTranscriptLine } from '../native-chat/transcript-line-decoders-claude'

class FakeChild extends EventEmitter {
  stdin = new PassThrough()
  stdout = new EventEmitter()
  stderr = new EventEmitter()
  killed = false

  kill = vi.fn(() => {
    this.killed = true
  })
}

describe('NativeCliSessionAdapter', () => {
  it('passes a folder added by /add-dir to every later Claude turn', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'claude-add-dir-'))
    try {
      const child = new FakeChild()
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: this test child supplies the streams/events consumed by the adapter; no process starts.
      const spawnProcess = vi.fn((_program: string, _args: readonly string[]) => child as never)
      const adapter = new NativeCliSessionAdapter('claude', { spawnProcess })
      const binding = { agent: 'claude', sessionId: 'add-dir-session', cwd: tmpdir() }
      await adapter.runSessionCommand(binding, 'add-dir', folder)
      await expect(adapter.runSessionCommand(binding, 'add-dir', '')).rejects.toThrow(
        'native_add_dir_path_required'
      )
      await adapter.send(binding, 'read it')
      const args = spawnProcess.mock.calls[0]?.[1] ?? []
      expect(args[args.indexOf('--add-dir') + 1]).toBe(folder)
      child.emit('exit', 0, null)
      await adapter.close()
    } finally {
      rmSync(folder, { recursive: true, force: true })
    }
  })

  it('retains a never-sent Claude session across adapter restart', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'claude-first-turn-restart-'))
    try {
      const first = new NativeCliSessionAdapter('claude', {
        pendingCreatesDirectory: () => directory
      })
      const created = await first.createSession({ agent: 'claude', sessionId: '' })
      await first.close()
      const child = new FakeChild()
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: this test child supplies the streams/events consumed by the adapter; no process starts.
      const spawnProcess = vi.fn((_program: string, _args: readonly string[]) => child as never)
      const restarted = new NativeCliSessionAdapter('claude', {
        pendingCreatesDirectory: () => directory,
        spawnProcess
      })
      await restarted.send({ agent: 'claude', sessionId: created.runtimeSessionId }, 'first turn')
      expect(spawnProcess.mock.calls[0]?.[1]).toContain('--session-id')
      expect(spawnProcess.mock.calls[0]?.[1]).not.toContain('--resume')
      child.emit('exit', 0, null)
      await restarted.close()
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })

  it('singleflights Claude context reads and waits before sending into that session', async () => {
    const child = new FakeChild()
    const spawnProcess = vi.fn(() => child as never)
    let resolveContext: ((value: NativeChatContextUsage | null) => void) | undefined
    const readClaudeContext = vi.fn(
      () =>
        new Promise<NativeChatContextUsage | null>((resolve) => {
          resolveContext = resolve
        })
    )
    const adapter = new NativeCliSessionAdapter('claude', { spawnProcess, readClaudeContext })
    const binding = { agent: 'claude' as const, sessionId: 'session-1', cwd: '/tmp/project' }
    const events: unknown[] = []
    adapter.onEvent((event) => events.push(event))

    const first = adapter.requestContextSnapshot(binding)
    const second = adapter.requestContextSnapshot(binding)
    const send = adapter.send(binding, 'next turn')
    expect(readClaudeContext).toHaveBeenCalledOnce()
    expect(spawnProcess).not.toHaveBeenCalled()
    resolveContext?.({
      measurement: 'current_context',
      usedTokens: 32_300,
      contextWindowTokens: 200_000,
      inputTokens: null,
      outputTokens: null,
      cachedInputTokens: null,
      providerExact: false,
      source: 'claude_context_command',
      reportedPercentage: 16,
      updatedAt: new Date().toISOString()
    })
    await Promise.all([first, second, send])
    expect(spawnProcess).toHaveBeenCalledOnce()
    expect(adapter.getContext(binding).contextUsage?.reportedPercentage).toBe(16)
    expect(events).toEqual(
      expect.arrayContaining([expect.objectContaining({ contextUsage: expect.any(Object) })])
    )
    await adapter.close()
  })

  it('checks the latest Room guard before spawning either send path', async () => {
    const child = new FakeChild()
    const spawnProcess = vi.fn(() => child as never)
    const adapter = new NativeCliSessionAdapter('claude', { spawnProcess })
    const binding = { agent: 'claude' as const, sessionId: 'guarded-claude' }
    const events: string[] = []
    adapter.onEvent((event) => {
      if (event.lifecycle) {
        events.push(event.lifecycle.state)
      }
    })
    const beforeSend = vi.fn(() => {
      throw new Error('room_grant_revoked')
    })

    await expect(adapter.send(binding, 'first', { beforeSend })).rejects.toThrow(
      'room_grant_revoked'
    )
    await expect(adapter.sendWithReceipt(binding, 'second', { beforeSend })).rejects.toThrow(
      'room_grant_revoked'
    )
    expect(beforeSend).toHaveBeenCalledTimes(2)
    expect(spawnProcess).not.toHaveBeenCalled()
    expect(events).toEqual([])

    await expect(adapter.send(binding, 'permitted')).resolves.toEqual({
      turnId: expect.stringMatching(/^native-turn:guarded-claude:/)
    })
    expect(spawnProcess).toHaveBeenCalledOnce()
    await adapter.close()
  })

  it('fences concurrent sends after the provider starts', async () => {
    const child = new FakeChild()
    const spawnProcess = vi.fn(() => child as never)
    const adapter = new NativeCliSessionAdapter('claude', { spawnProcess })
    const binding = { agent: 'claude' as const, sessionId: 'same-session' }
    await adapter.send(binding, 'first')
    await expect(adapter.send(binding, 'second')).rejects.toThrow('already processing a turn')
    const written: string[] = []
    child.stdin.on('data', (chunk: Buffer) => written.push(chunk.toString()))
    const aborting = adapter.abort(binding)
    child.stdin.once('finish', () => child.emit('close', 0, null))
    await aborting
    expect(spawnProcess).toHaveBeenCalledTimes(1)
    // The CLI is asked to end its turn, which keeps its background work; no signal is sent.
    expect(written.join('')).toContain('"subtype":"interrupt"')
    expect(child.kill).not.toHaveBeenCalled()
    await adapter.close()
  })

  it('does not spawn a prepared send after adapter close', async () => {
    const spawnProcess = vi.fn(() => new FakeChild() as never)
    const adapter = new NativeCliSessionAdapter('claude', { spawnProcess })
    await adapter.close()
    const send = adapter.send({ agent: 'claude', sessionId: 'closing-session' }, 'first')
    await expect(send).rejects.toThrow('native_cli_adapter_closed')
    expect(spawnProcess).not.toHaveBeenCalled()
  })

  it('mints provider-compatible UUID identities and uses create mode for the first turn', async () => {
    const claudeChild = new FakeChild()
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the in-memory child supplies the streams and events consumed by the adapter; no OS process runs.
    const claudeSpawn = vi.fn((_program: string, _args: readonly string[]) => claudeChild as never)
    const claude = new NativeCliSessionAdapter('claude', {
      spawnProcess: claudeSpawn,
      sessionIdFactory: () => '11111111-1111-4111-8111-111111111111'
    })
    const created = await claude.createSession!({ agent: 'claude', sessionId: '' })
    expect(created).toEqual({ runtimeSessionId: '11111111-1111-4111-8111-111111111111' })
    await claude.send({ agent: 'claude', sessionId: created.runtimeSessionId }, 'first')
    expect(claudeSpawn.mock.calls[0]?.[1]).toEqual([
      ...nativeCliCreateArgsForTests('claude', created.runtimeSessionId, 'first')
        .map((arg) => (arg === 'text' ? 'stream-json' : arg))
        .filter((arg) => arg !== 'first'),
      '--permission-prompt-tool',
      'stdio',
      '--permission-mode',
      'bypassPermissions'
    ])
    claudeChild.emit('exit', 0, null)
  })

  it('uses the provider-owned resume/session command for the Claude headless CLI', () => {
    expect(nativeCliArgsForTests('claude', 'claude-1', '只回复 OK')).toEqual([
      '-p',
      '--setting-sources',
      'user,project,local',
      '--resume',
      'claude-1',
      '--input-format',
      'text',
      '--output-format',
      'stream-json',
      '--verbose',
      '--include-partial-messages',
      '只回复 OK'
    ])
  })

  it('passes provider-specific reasoning effort only for the Claude headless CLI', () => {
    expect(nativeCliArgs('claude', 'claude-1', 'test', false, 'agent-gateway-auto')).not.toContain(
      '--model'
    )
    expect(nativeCliArgs('claude', 'claude-1', 'test', false, 'agent-gateway-auto')).not.toContain(
      'agent-gateway-auto'
    )
    expect(nativeCliArgs('claude', 'claude-1', 'test', false, 'sonnet', 'high')).toContain(
      '--effort'
    )
  })

  it('does not spawn when a session is only opened and emits a complete turn lifecycle', async () => {
    const child = new FakeChild()
    const spawnProcess = vi.fn(() => child as never)
    const adapter = new NativeCliSessionAdapter('claude', {
      command: 'claude-test',
      spawnProcess
    })
    const events: unknown[] = []
    adapter.onEvent((event) => events.push(event))

    await adapter.resume({ agent: 'claude', sessionId: 'stored-1' })
    expect(spawnProcess).not.toHaveBeenCalled()

    await adapter.send({ agent: 'claude', sessionId: 'stored-1' }, '只回复 OK')
    expect(spawnProcess).toHaveBeenCalledOnce()
    expect(events).toEqual([
      expect.objectContaining({
        binding: { agent: 'claude', sessionId: 'stored-1' },
        lifecycle: expect.objectContaining({ state: 'working' })
      })
    ])

    child.emit('exit', 0, null)
    expect(events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ lifecycle: expect.objectContaining({ state: 'completed' }) })
      ])
    )
    await adapter.close()
  })

  it('reports nothing more from a turn after it was stopped', async () => {
    const child = new FakeChild()
    const adapter = new NativeCliSessionAdapter('claude', {
      command: 'claude-test',
      spawnProcess: vi.fn(() => child as never)
    })
    const events: { lifecycle?: { state: string } }[] = []
    adapter.onEvent((event) => events.push(event))
    const binding = { agent: 'claude', sessionId: 'stored-stop' } as const
    await adapter.send(binding, 'long task')
    await adapter.abort(binding)
    // The killed CLI still flushes a frame that would otherwise read as new work.
    child.stdout.emit(
      'data',
      `${JSON.stringify({
        type: 'stream_event',
        event: { type: 'message_start', message: { id: 'late-message' } }
      })}\n${JSON.stringify({
        type: 'stream_event',
        event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'late' } }
      })}\n`
    )
    expect(events.map((event) => event.lifecycle?.state).filter(Boolean)).toEqual([
      'working',
      'interrupted'
    ])
    child.emit('exit', 0, null)
    await adapter.close()
  })

  it('starts the next turn only after the stopped Claude process has exited', async () => {
    const stopped = new FakeChild()
    const next = new FakeChild()
    const children = [stopped, next]
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: these test children supply the streams/events consumed by the adapter; no process starts.
    const spawnProcess = vi.fn(() => children.shift() as never)
    const adapter = new NativeCliSessionAdapter('claude', { command: 'claude-test', spawnProcess })
    const binding = { agent: 'claude', sessionId: 'stored-steer' } as const
    await adapter.send(binding, 'long task')
    // The queue sends next as soon as the stopped send rejects, before abort() has resolved.
    const aborting = adapter.abort(binding)
    const sending = adapter.send(binding, 'steered message')
    await new Promise((resolve) => setImmediate(resolve))
    // Two CLI processes on one session would both write its transcript.
    expect(spawnProcess).toHaveBeenCalledTimes(1)
    stopped.emit('close')
    await aborting
    await sending
    expect(spawnProcess).toHaveBeenCalledTimes(2)
    next.emit('exit', 0, null)
    await adapter.close()
  })

  it('normalizes a streaming assistant frame into a live central-chat message', async () => {
    const child = new FakeChild()
    const adapter = new NativeCliSessionAdapter('claude', {
      command: 'claude-test',
      spawnProcess: vi.fn(() => child as never)
    })
    const events: unknown[] = []
    adapter.onEvent((event) => events.push(event))
    await adapter.send({ agent: 'claude', sessionId: 'stored-2' }, '只回复 READY')

    child.stdout.emit(
      'data',
      `${JSON.stringify({
        type: 'stream_event',
        event: { type: 'message_start', message: { id: 'provider-message-1' } }
      })}\n`
    )
    child.stdout.emit(
      'data',
      `${JSON.stringify({
        type: 'stream_event',
        event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'READY' } }
      })}\n`
    )
    expect(events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          message: expect.objectContaining({
            id: 'provider-message-1',
            turnId: 'provider-message-1',
            role: 'assistant',
            blocks: [{ type: 'text', text: 'READY' }]
          })
        })
      ])
    )
    await adapter.close()
  })

  it('returns the Claude provider assistant message id as the exact Room turn', async () => {
    const child = new FakeChild()
    const adapter = new NativeCliSessionAdapter('claude', {
      command: 'claude-test',
      spawnProcess: vi.fn(() => child as never)
    })

    const pending = adapter.sendWithReceipt(
      { agent: 'claude', sessionId: 'stored-claude-receipt' },
      '只回复 READY'
    )
    child.stdout.emit(
      'data',
      `${JSON.stringify({
        type: 'assistant',
        session_id: 'stored-claude-receipt',
        message: {
          id: 'claude-tool-exchange',
          content: [{ type: 'tool_use', id: 'read-tool', name: 'Read', input: {} }]
        }
      })}\n`
    )
    child.stdout.emit(
      'data',
      `${JSON.stringify({
        type: 'stream_event',
        session_id: 'stored-claude-receipt',
        event: { type: 'message_start', message: { id: 'claude-assistant-message-1' } }
      })}\n`
    )
    child.stdout.emit(
      'data',
      `${JSON.stringify({
        type: 'stream_event',
        session_id: 'stored-claude-receipt',
        event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'READY' } }
      })}\n`
    )
    child.stdout.emit(
      'data',
      `${JSON.stringify({
        type: 'result',
        session_id: 'stored-claude-receipt',
        subtype: 'success'
      })}\n`
    )
    child.emit('exit', 0, null)

    await expect(pending).resolves.toEqual({ turnId: 'claude-assistant-message-1' })
    const durable = decodeClaudeTranscriptLine(
      JSON.stringify({
        type: 'assistant',
        message: { id: 'claude-assistant-message-1', content: [{ type: 'text', text: 'READY' }] }
      }),
      'transcript-row'
    )
    expect((await pending).turnId).toBe(durable?.turnId)
    await adapter.close()
  })

  it('returns the final Claude assistant ID after tool and commentary messages', async () => {
    const child = new FakeChild()
    const adapter = new NativeCliSessionAdapter('claude', {
      command: 'claude-test',
      // SAFETY: this seam only receives protocol frames from the isolated fake child.
      spawnProcess: vi.fn(() => child as never)
    })
    const pending = adapter.sendWithReceipt(
      { agent: 'claude', sessionId: 'multi-message-claude' },
      'Check evidence and reply with the final JSON'
    )
    for (const id of ['tool-commentary', 'final-json']) {
      child.stdout.emit(
        'data',
        `${JSON.stringify({
          type: 'assistant',
          session_id: 'multi-message-claude',
          message: {
            id,
            content: [{ type: 'text', text: id === 'final-json' ? '{"ok":true}' : 'Checking' }]
          }
        })}\n`
      )
    }
    child.stdout.emit(
      'data',
      `${JSON.stringify({ type: 'result', session_id: 'multi-message-claude', subtype: 'success' })}\n`
    )
    child.emit('exit', 0, null)
    await expect(pending).resolves.toEqual({ turnId: 'final-json' })
    await adapter.close()
  })

  it('fails a Room receipt when the CLI never exposes a provider turn id', async () => {
    const child = new FakeChild()
    const adapter = new NativeCliSessionAdapter('claude', {
      command: 'grok-test',
      spawnProcess: vi.fn(() => child as never)
    })

    const pending = adapter.sendWithReceipt(
      { agent: 'claude', sessionId: 'stored-grok-no-receipt' },
      '只回复 READY'
    )
    child.stdout.emit('data', `${JSON.stringify({ type: 'text', data: 'READY' })}\n`)
    child.stdout.emit('data', `${JSON.stringify({ type: 'end', stopReason: 'end_turn' })}\n`)
    child.emit('exit', 0, null)

    await expect(pending).rejects.toThrow('native_cli_turn_unconfirmed')
    await adapter.close()
  })

  it('trusts a successful structured result even when the wrapper exits non-zero', async () => {
    const child = new FakeChild()
    const adapter = new NativeCliSessionAdapter('claude', {
      command: 'grok-test',
      spawnProcess: vi.fn(() => child as never)
    })
    const events: unknown[] = []
    adapter.onEvent((event) => events.push(event))

    await adapter.send({ agent: 'claude', sessionId: 'stored-3' }, '只回复 READY')
    child.stdout.emit(
      'data',
      `${JSON.stringify({ type: 'result', subtype: 'success', result: 'READY' })}\n`
    )
    child.emit('exit', 1, null)

    expect(events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          lifecycle: expect.objectContaining({ state: 'completed' })
        })
      ])
    )
    expect(events).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ error: expect.any(String) })])
    )
    await adapter.close()
  })

  it('does not mark a zero-exit unsuccessful structured result as completed', async () => {
    const child = new FakeChild()
    const adapter = new NativeCliSessionAdapter('claude', {
      command: 'claude-test',
      spawnProcess: vi.fn(() => child as never)
    })
    const events: unknown[] = []
    adapter.onEvent((event) => events.push(event))

    await adapter.send({ agent: 'claude', sessionId: 'stored-4' }, '只回复 READY')
    child.stdout.emit(
      'data',
      `${JSON.stringify({ type: 'result', subtype: 'error_during_execution', result: 'auth_required' })}\n`
    )
    child.emit('exit', 0, null)

    expect(events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          error: 'auth_required',
          lifecycle: expect.objectContaining({ state: 'interrupted' })
        })
      ])
    )
    expect(events).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ lifecycle: expect.objectContaining({ state: 'completed' }) })
      ])
    )
    await adapter.close()
  })

  it('flushes a final unterminated structured result before process exit', async () => {
    const child = new FakeChild()
    const adapter = new NativeCliSessionAdapter('claude', {
      command: 'claude-test',
      spawnProcess: vi.fn(() => child as never)
    })
    const events: unknown[] = []
    adapter.onEvent((event) => events.push(event))

    await adapter.send({ agent: 'claude', sessionId: 'stored-5' }, '只回复 READY')
    child.stdout.emit('data', JSON.stringify({ type: 'result', result: 'READY' }))
    child.emit('exit', 0, null)

    expect(events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ lifecycle: expect.objectContaining({ state: 'completed' }) })
      ])
    )
    await adapter.close()
  })
  it('keeps the model picker in the snapshot returned after a permission mode change', async () => {
    class Adapter extends NativeCliSessionAdapter {
      catalog() {
        return this.controls.models
      }
    }
    const adapter = new Adapter('claude', {})
    vi.spyOn(adapter.catalog(), 'list').mockResolvedValue([
      {
        id: 'opus',
        label: 'Opus',
        effortLevels: ['high'],
        supportsFastMode: false,
        isDefault: true
      }
    ])
    const binding = { agent: 'claude', sessionId: 'mode-change' } as const
    const snapshot = await adapter.setSessionControl(binding, 'permissionMode', 'bypassPermissions')
    expect(snapshot.options.map((option) => option.id)).toEqual(
      expect.arrayContaining(['model', 'permissionMode'])
    )
    await adapter.close()
  })
})

it('registers a running Claude turn with the account owner until its process closes', async () => {
  const { liveClaudeStructuredChildCount } = await import('../claude-accounts/live-pty-gate')
  const child = new FakeChild()
  const adapter = new NativeCliSessionAdapter('claude', {
    spawnProcess: vi.fn(() => child as never)
  })
  const before = liveClaudeStructuredChildCount()
  await adapter.send({ agent: 'claude', sessionId: 'gate-session' }, 'work')
  expect(liveClaudeStructuredChildCount()).toBe(before + 1)
  child.emit('close', 0, null)
  expect(liveClaudeStructuredChildCount()).toBe(before)
  await adapter.close()
})
