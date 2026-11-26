import { afterEach, describe, expect, it, vi } from 'vitest'
import { NATIVE_SESSION_CAPABILITY_PROFILES } from '../../shared/agent-studio/native-session-capability-types'
import type {
  NativeSessionAdapter,
  NativeSessionBinding,
  NativeSessionEvent
} from '../../shared/native-session-adapter-types'
import type { NativeChatQueueScope } from '../../shared/native-chat-message-queue'
import { NativeSessionAttachmentsSchema } from '../../shared/native-session-attachments'
import { NativeChatMessageQueue } from './native-chat-message-queue'
import { _resetTracerForTests } from '../observability/tracer'

function fixture(agent: string, appendInput?: NativeSessionAdapter['appendInput']) {
  const binding: NativeSessionBinding = {
    agent,
    sessionId: 'provider-session',
    managedAgentId: 'managed-agent',
    cwd: '/workspace'
  }
  const scope: NativeChatQueueScope = { hostKey: 'local', binding }
  const listeners = new Set<(event: NativeSessionEvent) => void>()
  const send = vi.fn(async (_binding: NativeSessionBinding, _text: string, options?) => {
    options?.beforeSend()
    return { turnId: `turn-${send.mock.calls.length}` }
  }) satisfies NativeSessionAdapter['send']
  const adapter: NativeSessionAdapter = {
    capabilities: NATIVE_SESSION_CAPABILITY_PROFILES.grokAcp,
    attachmentInput: { image: 'none', file: 'none', directory: 'none' },
    supportsSendGuard: true,
    resume: vi.fn().mockResolvedValue({ runtimeSessionId: 'runtime', messages: [] }),
    send,
    abort: vi.fn().mockResolvedValue(undefined),
    inspectExecutionState: vi.fn().mockResolvedValue('exited'),
    onEvent: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    close: vi.fn().mockResolvedValue(undefined),
    ...(appendInput ? { appendInput } : {})
  }
  const emit = (event: Omit<NativeSessionEvent, 'binding'>) => {
    for (const listener of listeners) {
      listener({ binding, ...event })
    }
  }
  const owner = new NativeChatMessageQueue({
    databasePath: ':memory:',
    validateAttachments: async (input) => NativeSessionAttachmentsSchema.parse(input ?? []),
    adapters: new Map([[agent, adapter]])
  })
  cleanups.push(() => owner.close())
  const lifecycle = (state: 'working' | 'completed' | 'interrupted', turnId: string) =>
    emit({ lifecycle: { state, turnId, timestamp: Date.now() } })
  const tool = (callId: string, state: 'running' | 'completed') =>
    emit({
      message: {
        id: `m-${callId}-${state}`,
        role: 'assistant',
        source: 'transcript',
        timestamp: Date.now(),
        blocks: [
          { type: 'tool-call', name: 'Bash', callId, input: { command: 'pnpm test' }, state }
        ]
      }
    })
  const typed = (text: string) =>
    owner.enqueue({ ...scope, idempotencyKey: text, text, operatorSent: true })
  const item = (id: string) => owner.list(scope).items.find((entry) => entry.id === id)
  return { scope, adapter, send, owner, lifecycle, tool, typed, item }
}

const cleanups: (() => void)[] = []
afterEach(() => {
  _resetTracerForTests()
  while (cleanups.length > 0) {
    cleanups.pop()?.()
  }
})

describe('native chat auto steer', () => {
  it('writes a supplement into the running turn of a system that takes input mid-turn', async () => {
    const appendInput = vi.fn().mockResolvedValue(true)
    const chat = fixture('codex', appendInput)
    const first = chat.typed('first')
    await vi.waitFor(() => expect(chat.send).toHaveBeenCalledTimes(1))
    chat.lifecycle('working', 'turn-1')
    const second = chat.typed('second')
    await vi.waitFor(() => expect(appendInput).toHaveBeenCalledTimes(1))
    // The person's own words only, as the system's own app would write them.
    expect(appendInput.mock.calls[0]?.[1]).toBe('second')
    expect(appendInput.mock.calls[0]?.[2]).toMatchObject({
      expectedTurnId: 'turn-1',
      expectedAttemptId: first.id
    })
    await vi.waitFor(() =>
      expect(chat.item(second.id)?.merge).toEqual({ intoItemId: first.id, via: 'inject' })
    )
    expect(chat.adapter.abort).not.toHaveBeenCalled()
    chat.lifecycle('completed', 'turn-1')
    await vi.waitFor(() => expect(chat.item(second.id)?.status).toBe('completed'))
    expect(chat.item(second.id)?.turnId).toBe('turn-1')
    expect(chat.send).toHaveBeenCalledTimes(1)
  })

  it('leaves the supplement queued when the turn refuses it, and unconfirmed when the write is lost', async () => {
    const appendInput = vi
      .fn()
      .mockResolvedValueOnce(false)
      .mockRejectedValueOnce(new Error('native_session_append_unverifiable'))
    const chat = fixture('claude', appendInput)
    chat.typed('first')
    await vi.waitFor(() => expect(chat.send).toHaveBeenCalledTimes(1))
    const refused = chat.typed('refused')
    await vi.waitFor(() => expect(appendInput).toHaveBeenCalledTimes(1))
    await vi.waitFor(() => expect(chat.item(refused.id)?.merge).toBeUndefined())
    expect(chat.item(refused.id)?.status).toBe('queued')
    chat.lifecycle('working', 'turn-1')
    await vi.waitFor(() => expect(appendInput).toHaveBeenCalledTimes(2))
    await vi.waitFor(() => expect(chat.item(refused.id)?.status).toBe('unknown'))
    expect(chat.item(refused.id)?.errorCode).toBe('native_chat_merge_unverifiable')
  })

  it('never merges another sender’s message into the reply in progress', async () => {
    const appendInput = vi.fn().mockResolvedValue(true)
    const chat = fixture('codex', appendInput)
    chat.typed('first')
    await vi.waitFor(() => expect(chat.send).toHaveBeenCalledTimes(1))
    chat.lifecycle('working', 'turn-1')
    chat.owner.enqueue({ ...chat.scope, idempotencyKey: 'workflow', text: 'workflow' })
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(appendInput).not.toHaveBeenCalled()
  })

  it('keeps an ACP supplement queued and sends it after the reply, never stopping the reply', async () => {
    const chat = fixture('grok')
    const first = chat.typed('first')
    await vi.waitFor(() => expect(chat.send).toHaveBeenCalledTimes(1))
    chat.lifecycle('working', 'turn-1')
    chat.tool('c1', 'running')
    const second = chat.typed('second')
    chat.tool('c1', 'completed')
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(chat.adapter.abort).not.toHaveBeenCalled()
    expect(chat.item(second.id)?.status).toBe('queued')
    expect(chat.item(second.id)?.merge).toBeUndefined()
    expect(chat.item(second.id)?.steerWaitingFor).toBeUndefined()
    chat.lifecycle('completed', 'turn-1')
    await vi.waitFor(() => expect(chat.send).toHaveBeenCalledTimes(2))
    expect(chat.send.mock.calls[1]?.[1]).toBe('second')
    expect(chat.item(first.id)?.status).toBe('completed')
  })
})
