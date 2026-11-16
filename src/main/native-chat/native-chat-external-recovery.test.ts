import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { NativeChatMessageQueue } from './native-chat-message-queue'
import type { NativeSessionEvent } from '../../shared/native-session-adapter-types'
import { expect, it, vi } from 'vitest'
import { NATIVE_SESSION_CAPABILITY_PROFILES } from '../../shared/agent-studio/collaboration-kernel-types'
import type {
  NativeSessionAdapter,
  NativeSessionExecutionState
} from '../../shared/native-session-adapter-types'
import { NativeChatMessageQueueStore } from './native-chat-message-queue-store'
import { inspectExternalNativeExecution } from './native-chat-external-recovery'

const scope = { hostKey: 'local' as const, binding: { agent: 'claude', sessionId: 'original' } }
const now = '2026-10-31T00:00:00Z'

it.each(['changed', 'closed', 'throw'] as const)(
  'refuses stale or absent host evidence: %s',
  async (scenario) => {
    const store = new NativeChatMessageQueueStore(':memory:')
    let closed = false
    store.putScopeState(scope, 'unknown', now, 'original-turn')
    const inspect = vi.fn(async (): Promise<NativeSessionExecutionState> => {
      if (scenario === 'changed') {
        store.putScopeState(scope, 'working', now, 'new-turn')
      } else if (scenario === 'closed') {
        closed = true
      } else {
        throw new Error('host disconnected')
      }
      return 'exited'
    })
    const adapter: NativeSessionAdapter = {
      capabilities: NATIVE_SESSION_CAPABILITY_PROFILES.nativeCli,
      inspectExecutionState: inspect,
      resume: async () => ({ runtimeSessionId: 'original', messages: [] }),
      send: async () => {},
      abort: async () => {},
      close: async () => {},
      onEvent: () => () => {}
    }
    try {
      const result = inspectExternalNativeExecution(scope, store, adapter, () => closed)
      if (scenario === 'throw') {
        expect(await result).toBe('unverifiable')
      } else {
        await expect(result).rejects.toThrow('native_chat_external_execution_changed')
      }
      expect(inspect).toHaveBeenCalledWith(scope.binding, 'original-turn')
    } finally {
      store.close()
    }
  }
)

it.each(['live'] as const)(
  'keeps a restarted unknown queue while the owner still executes: %s',
  async (state) => {
    const directory = mkdtempSync(join(tmpdir(), 'native-chat-external-proof-'))
    let listener: ((event: NativeSessionEvent) => void) | undefined
    const send = vi.fn(async () => ({ turnId: 'new-turn' }))
    const adapter: NativeSessionAdapter = {
      capabilities: NATIVE_SESSION_CAPABILITY_PROFILES.nativeCli,
      resume: async () => ({ runtimeSessionId: scope.binding.sessionId, messages: [] }),
      send,
      abort: async () => {},
      close: async () => {},
      inspectExecutionState: vi.fn().mockResolvedValue(state),
      onEvent: (fn) => {
        listener = fn
        return () => {
          listener = undefined
        }
      }
    }
    const create = () =>
      new NativeChatMessageQueue({
        databasePath: join(directory, 'queue.sqlite'),
        adapters: new Map([['claude', adapter]])
      })
    const owner = create()
    let next: NativeChatMessageQueue | undefined
    try {
      listener?.({
        binding: scope.binding,
        lifecycle: { state: 'working', turnId: 'external-turn', timestamp: Date.now() }
      })
      const waiting = owner.enqueue({ ...scope, idempotencyKey: 'waiting', text: 'later' })
      owner.close()
      next = create()
      await expect(next.resolveExternalUnknown(scope)).rejects.toThrow(
        'native_chat_external_execution_unconfirmed'
      )
      expect(next.list(scope).blockedReason).toBe('external_unknown')
      expect(next.list(scope).items[0]).toMatchObject({ id: waiting.id, status: 'queued' })
      expect(send).not.toHaveBeenCalled()
    } finally {
      owner.close()
      next?.close()
      rmSync(directory, { recursive: true, force: true })
    }
  }
)

it('releases an unverifiable pre-restart turn on explicit abandon after a stop attempt', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'native-chat-external-abandon-'))
  let listener: ((event: NativeSessionEvent) => void) | undefined
  const send = vi.fn(async (_binding, _text, options?: { beforeSend?: () => void }) => {
    options?.beforeSend?.()
    return { turnId: 'new-turn' }
  })
  const abort = vi.fn(async () => {})
  const adapter: NativeSessionAdapter = {
    capabilities: NATIVE_SESSION_CAPABILITY_PROFILES.nativeCli,
    resume: async () => ({ runtimeSessionId: scope.binding.sessionId, messages: [] }),
    send,
    abort,
    close: async () => {},
    inspectExecutionState: vi.fn().mockResolvedValue('unverifiable'),
    onEvent: (fn) => {
      listener = fn
      return () => {
        listener = undefined
      }
    }
  }
  const create = () =>
    new NativeChatMessageQueue({
      databasePath: join(directory, 'queue.sqlite'),
      adapters: new Map([['claude', adapter]])
    })
  const owner = create()
  let next: NativeChatMessageQueue | undefined
  try {
    listener?.({
      binding: scope.binding,
      lifecycle: { state: 'working', turnId: 'external-turn', timestamp: Date.now() }
    })
    owner.enqueue({ ...scope, idempotencyKey: 'waiting', text: 'later' })
    owner.close()
    next = create()
    expect(next.list(scope).blockedReason).toBe('external_unknown')
    expect(await next.reviewExternalUnknown(scope)).toBe('unverifiable')
    await next.resolveExternalUnknown(scope)
    expect(abort).toHaveBeenCalledWith(scope.binding)
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1))
  } finally {
    owner.close()
    next?.close()
    rmSync(directory, { recursive: true, force: true })
  }
})
