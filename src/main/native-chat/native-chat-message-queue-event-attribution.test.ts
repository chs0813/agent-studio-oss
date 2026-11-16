import { afterEach, expect, it, vi } from 'vitest'
import { NATIVE_SESSION_CAPABILITY_PROFILES } from '../../shared/agent-studio/native-session-capability-types'
import type {
  NativeSessionAdapter,
  NativeSessionBinding,
  NativeSessionEvent
} from '../../shared/native-session-adapter-types'
import type { NativeChatQueueScope } from '../../shared/native-chat-message-queue'
import { NativeChatMessageQueue } from './native-chat-message-queue'

const binding: NativeSessionBinding = { agent: 'grok', sessionId: 'attribution-session' }
const scope: NativeChatQueueScope = { hostKey: 'local', binding }
const cleanups: (() => void)[] = []

afterEach(() => {
  while (cleanups.length) {
    cleanups.pop()?.()
  }
})

function fixture(
  validateAttachments: () => Promise<[]> = async () => [],
  turnCorrelation?: NativeSessionAdapter['turnCorrelation'],
  supportsTurnStartReceipt?: true
) {
  const listeners = new Set<(event: NativeSessionEvent) => void>()
  let resolveSend: ((value: { turnId: string }) => void) | undefined
  const send = vi.fn(
    async (_binding: NativeSessionBinding, _text: string) =>
      new Promise<{ turnId: string }>((resolve) => {
        resolveSend = resolve
      })
  )
  const adapter: NativeSessionAdapter = {
    turnCorrelation,
    supportsTurnStartReceipt,
    capabilities: NATIVE_SESSION_CAPABILITY_PROFILES.grokAcp,
    attachmentInput: {
      image: 'provider_content',
      file: 'local_path_reference',
      directory: 'local_path_reference'
    },
    send,
    resume: vi.fn().mockResolvedValue({ runtimeSessionId: binding.sessionId, messages: [] }),
    abort: vi.fn().mockResolvedValue(undefined),
    onEvent: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    close: vi.fn().mockResolvedValue(undefined)
  }
  const queue = new NativeChatMessageQueue({
    databasePath: ':memory:',
    adapters: new Map([['grok', adapter]]),
    validateAttachments
  })
  cleanups.push(() => queue.close())
  return {
    queue,
    adapter,
    send,
    resolve: (turnId: string) => resolveSend?.({ turnId }),
    emit: (state: 'working' | 'completed' | 'interrupted', turnId: string) => {
      for (const listener of listeners) {
        listener({ binding, lifecycle: { state, turnId, timestamp: Date.now() } })
      }
    }
  }
}

it('waits for the durable terminal event after a receipt path acknowledges only acceptance', async () => {
  const provider = fixture(undefined, 'durable_history')
  provider.adapter.sendWithReceipt = vi.fn().mockImplementation(async () => {
    provider.emit('working', 'durable-turn')
    return { turnId: 'durable-turn' }
  })
  provider.queue.enqueue({ ...scope, idempotencyKey: 'durable-ack', text: 'prepare' })
  await vi.waitFor(() => expect(provider.queue.list(scope).items[0]?.turnId).toBe('durable-turn'))
  expect(provider.queue.list(scope).items[0]?.status).toBe('working')
  expect(provider.send).not.toHaveBeenCalled()
  provider.emit('completed', 'durable-turn')
  expect(provider.queue.list(scope).items[0]?.status).toBe('completed')
})

it('keeps provider interruption authoritative after the exact start acknowledgement', async () => {
  const provider = fixture(undefined, 'provider', true)
  provider.adapter.sendWithReceipt = vi.fn().mockRejectedValue(new Error('Interrupted'))
  provider.queue.enqueue({ ...scope, idempotencyKey: 'provider-abort', text: 'hello' })
  await vi.waitFor(() => expect(provider.send).toHaveBeenCalledTimes(1))
  provider.resolve('accepted-provider-turn')
  await vi.waitFor(() =>
    expect(provider.queue.list(scope).items[0]?.turnId).toBe('accepted-provider-turn')
  )
  provider.emit('working', 'accepted-provider-turn')
  provider.emit('interrupted', 'accepted-provider-turn')
  expect(provider.queue.list(scope).items[0]?.status).toBe('interrupted')
  expect(provider.adapter.sendWithReceipt).not.toHaveBeenCalled()
})

it('retains an early provider interruption until the matching start acknowledgement arrives', async () => {
  const provider = fixture(undefined, 'provider', true)
  provider.adapter.sendWithReceipt = vi.fn().mockRejectedValue(new Error('Interrupted'))
  provider.queue.enqueue({ ...scope, idempotencyKey: 'early-provider-abort', text: 'hello' })
  await vi.waitFor(() => expect(provider.send).toHaveBeenCalledTimes(1))
  provider.emit('interrupted', 'accepted-provider-turn')
  expect(provider.queue.list(scope).items[0]?.status).toBe('submitted')
  provider.resolve('accepted-provider-turn')
  await vi.waitFor(() => expect(provider.queue.list(scope).items[0]?.status).toBe('interrupted'))
  expect(provider.queue.list(scope).items[0]?.turnId).toBe('accepted-provider-turn')
  expect(provider.adapter.sendWithReceipt).not.toHaveBeenCalled()
})

it('waits for the exact durable-history terminal event after its receipt returns an accepted id', async () => {
  const provider = fixture(undefined, 'durable_history')
  provider.adapter.sendWithReceipt = vi.fn(async () => ({ turnId: 'original-receipt' }))
  provider.queue.enqueue({ ...scope, idempotencyKey: 'durable', text: 'original task' })
  await vi.waitFor(() =>
    expect(provider.queue.list(scope).items[0]?.turnId).toBe('original-receipt')
  )
  expect(provider.queue.list(scope).items[0]?.status).toBe('submitted')
  provider.emit('completed', 'other-turn')
  expect(provider.queue.list(scope).items[0]?.status).toBe('submitted')
  provider.emit('working', 'original-receipt')
  expect(provider.queue.list(scope).items[0]?.status).toBe('working')
  provider.emit('completed', 'original-receipt')
  expect(provider.queue.list(scope).items[0]?.status).toBe('completed')
  expect(provider.send).not.toHaveBeenCalled()
  expect(provider.adapter.sendWithReceipt).toHaveBeenCalledOnce()
})

it('uses the native turn receipt instead of a send path that returns no id', async () => {
  const provider = fixture()
  const receipt = vi.fn().mockResolvedValue({ turnId: 'openclaw-turn' })
  provider.adapter.sendWithReceipt = receipt
  provider.queue.enqueue({ ...scope, idempotencyKey: 'receipt', text: 'hello' })
  await vi.waitFor(() => expect(receipt).toHaveBeenCalledTimes(1))
  expect(provider.send).not.toHaveBeenCalled()
  await vi.waitFor(() => expect(provider.queue.list(scope).items[0]?.turnId).toBe('openclaw-turn'))
  await vi.waitFor(() => expect(provider.queue.list(scope).items[0]?.status).toBe('completed'))
})

it('keeps a submitted turn unknown when the provider omits its identity', async () => {
  const provider = fixture()
  provider.adapter.sendWithReceipt = vi.fn().mockResolvedValue({})
  provider.queue.enqueue({ ...scope, idempotencyKey: 'missing', text: 'hello' })
  await vi.waitFor(() => expect(provider.queue.list(scope).items[0]?.status).toBe('unknown'))
  expect(provider.queue.list(scope).items[0]?.errorCode).toBe(
    'native_chat_queue_turn_receipt_missing'
  )
})

it('defers a queued send when external work starts during pre-send validation', async () => {
  let releaseValidation: (() => void) | undefined
  const validation = new Promise<[]>((resolve) => {
    releaseValidation = () => resolve([])
  })
  const provider = fixture(() => validation)
  provider.queue.enqueue({ ...scope, idempotencyKey: 'after-room', text: 'later' })
  await vi.waitFor(() => expect(provider.queue.list(scope).items[0]?.status).toBe('dispatching'))
  provider.emit('working', 'room-turn')
  releaseValidation?.()
  await vi.waitFor(() => expect(provider.queue.list(scope).blockedReason).toBe('external_working'))
  expect(provider.send).not.toHaveBeenCalled()
  provider.emit('completed', 'room-turn')
  await vi.waitFor(() => expect(provider.send).toHaveBeenCalledTimes(1))
})

it('does not misattribute an early external completion to the queued send', async () => {
  const provider = fixture()
  provider.queue.enqueue({ ...scope, idempotencyKey: 'first', text: 'first' })
  provider.queue.enqueue({ ...scope, idempotencyKey: 'second', text: 'second' })
  await vi.waitFor(() => expect(provider.send).toHaveBeenCalledTimes(1))
  provider.emit('working', 'room-turn')
  provider.emit('completed', 'room-turn')
  expect(provider.queue.list(scope).items[0]?.status).not.toBe('completed')
  provider.resolve('queue-turn')
  await vi.waitFor(() => expect(provider.queue.list(scope).items[0]?.turnId).toBe('queue-turn'))
  expect(provider.send).toHaveBeenCalledTimes(1)
  provider.emit('completed', 'queue-turn')
  await vi.waitFor(() => expect(provider.send).toHaveBeenCalledTimes(2))
})

it('reconciles the exact early terminal event after send returns its turn id', async () => {
  const provider = fixture()
  provider.queue.enqueue({ ...scope, idempotencyKey: 'first', text: 'first' })
  provider.queue.enqueue({ ...scope, idempotencyKey: 'second', text: 'second' })
  await vi.waitFor(() => expect(provider.send).toHaveBeenCalledTimes(1))
  provider.emit('completed', 'queue-turn')
  expect(provider.queue.list(scope).items[0]?.status).not.toBe('completed')
  provider.resolve('queue-turn')
  await vi.waitFor(() => expect(provider.queue.list(scope).items[0]?.status).toBe('completed'))
  await vi.waitFor(() => expect(provider.send).toHaveBeenCalledTimes(2))
})

it('does not fence the next submission on intermediate message IDs covered by a terminal receipt', async () => {
  const provider = fixture()
  provider.adapter.sendWithReceipt = provider.send
  provider.queue.enqueue({ ...scope, idempotencyKey: 'terminal-first', text: 'first' })
  provider.queue.enqueue({ ...scope, idempotencyKey: 'terminal-next', text: 'next' })
  await vi.waitFor(() => expect(provider.send).toHaveBeenCalledTimes(1))
  provider.emit('working', 'tool-message')
  provider.emit('working', 'final-message')
  provider.emit('completed', 'final-message')
  provider.resolve('final-message')
  await vi.waitFor(() => expect(provider.queue.list(scope).items[0]?.status).toBe('completed'))
  await vi.waitFor(() => expect(provider.send).toHaveBeenCalledTimes(2))
  expect(provider.queue.list(scope).blockedReason).not.toBe('external_working')
})
