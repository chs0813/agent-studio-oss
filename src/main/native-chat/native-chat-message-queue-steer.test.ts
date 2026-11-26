import { afterEach, describe, expect, it, vi } from 'vitest'
import { NATIVE_SESSION_CAPABILITY_PROFILES } from '../../shared/agent-studio/native-session-capability-types'
import type {
  NativeSessionAdapter,
  NativeSessionBinding,
  NativeSessionEvent,
  NativeSessionSendOptions
} from '../../shared/native-session-adapter-types'
import type { NativeChatQueueScope } from '../../shared/native-chat-message-queue'
import { NativeSessionAttachmentsSchema } from '../../shared/native-session-attachments'
import { NativeChatMessageQueue } from './native-chat-message-queue'
import { _resetTracerForTests } from '../observability/tracer'

const binding: NativeSessionBinding = {
  agent: 'grok',
  sessionId: 'provider-session',
  managedAgentId: 'managed-agent',
  cwd: '/workspace'
}
const scope: NativeChatQueueScope = { hostKey: 'local', binding }

type AdapterFixture = {
  adapter: NativeSessionAdapter
  send: ReturnType<typeof vi.fn<NonNullable<NativeSessionAdapter['sendWithReceipt']>>>
  emit: (event: NativeSessionEvent) => void
  setSend: (
    implementation: (options: NativeSessionSendOptions) => Promise<{ turnId: string }>
  ) => void
}

function adapterFixture(supportsSendGuard = true): AdapterFixture {
  const listeners = new Set<(event: NativeSessionEvent) => void>()
  const send = vi.fn(
    async (_binding: NativeSessionBinding, _text: string, options?: NativeSessionSendOptions) => {
      options?.beforeSend()
      return { turnId: `turn-${send.mock.calls.length}` }
    }
  )
  const emit = (event: NativeSessionEvent) => {
    for (const listener of listeners) {
      listener(event)
    }
  }
  const adapter: NativeSessionAdapter = {
    capabilities: NATIVE_SESSION_CAPABILITY_PROFILES.grokAcp,
    attachmentInput: {
      image: 'provider_content',
      file: 'local_path_reference',
      directory: 'local_path_reference'
    },
    ...(supportsSendGuard ? { supportsSendGuard: true as const } : {}),
    resume: vi.fn().mockResolvedValue({ runtimeSessionId: 'runtime', messages: [] }),
    send,
    abort: vi.fn().mockResolvedValue(undefined),
    inspectExecutionState: vi.fn().mockResolvedValue('exited'),
    onEvent: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    close: vi.fn().mockResolvedValue(undefined)
  }
  return {
    adapter,
    send,
    emit,
    setSend: (implementation) => {
      send.mockImplementation(async (_binding, _text, options) =>
        implementation(options ?? { beforeSend: () => {} })
      )
    }
  }
}

function lifecycle(
  state: 'working' | 'completed' | 'interrupted',
  turnId: string,
  eventBinding = binding
): NativeSessionEvent {
  return { binding: eventBinding, lifecycle: { state, turnId, timestamp: Date.now() } }
}

function queue(
  adapter: AdapterFixture,
  databasePath = ':memory:',
  options: {
    maxOpenItemsPerScope?: number
    maxOpenItemsTotal?: number
    adapters?: ReadonlyMap<string, NativeSessionAdapter>
  } = {}
) {
  return new NativeChatMessageQueue({
    databasePath,
    validateAttachments: async (input) => NativeSessionAttachmentsSchema.parse(input ?? []),
    ...options,
    adapters: options.adapters ?? new Map([['grok', adapter.adapter]])
  })
}

const cleanups: (() => void)[] = []
afterEach(() => {
  _resetTracerForTests()
  while (cleanups.length > 0) {
    cleanups.pop()?.()
  }
})

describe('native chat queue steering', () => {
  it('keeps the next message queued after cancellation while the original native turn is live', async () => {
    const provider = adapterFixture()
    vi.mocked(provider.adapter.inspectExecutionState!).mockResolvedValue('live')
    const owner = queue(provider)
    cleanups.push(() => owner.close())
    const first = owner.enqueue({ ...scope, idempotencyKey: 'first', text: 'first' })
    const second = owner.enqueue({ ...scope, idempotencyKey: 'second', text: 'second' })
    await vi.waitFor(() => expect(provider.send).toHaveBeenCalledTimes(1))
    provider.emit(lifecycle('working', 'turn-1'))
    await owner.abortItem(scope, first.id)
    await new Promise((resolve) => setImmediate(resolve))
    expect(provider.send).toHaveBeenCalledTimes(1)
    expect(owner.list(scope).items.find((item) => item.id === second.id)?.status).toBe('queued')
    vi.mocked(provider.adapter.inspectExecutionState!).mockResolvedValue('exited')
    provider.emit(lifecycle('interrupted', 'turn-1'))
    await vi.waitFor(() => expect(provider.send).toHaveBeenCalledTimes(2))
  })
  it('steers a waiting message ahead of the others and stops the reply in progress', async () => {
    const provider = adapterFixture()
    const owner = queue(provider)
    cleanups.push(() => owner.close())
    owner.enqueue({ ...scope, idempotencyKey: 'one', text: 'first' })
    owner.enqueue({ ...scope, idempotencyKey: 'two', text: 'second' })
    const third = owner.enqueue({ ...scope, idempotencyKey: 'three', text: 'third' })
    await vi.waitFor(() => expect(provider.send).toHaveBeenCalledTimes(1))
    provider.emit(lifecycle('working', 'turn-1'))
    await owner.steerQueued(scope, third.id)
    expect(provider.adapter.abort).toHaveBeenCalledWith(binding)
    expect(owner.list(scope).items.map((item) => item.text)).toEqual(['third', 'first', 'second'])
    provider.emit(lifecycle('interrupted', 'turn-1'))
    await vi.waitFor(() => expect(provider.send).toHaveBeenCalledTimes(2))
    // One short interrupt line, then the person's words; no tool commands, no instructions.
    expect(provider.send.mock.calls[1]?.[1]).toBe('[用户中断了上一轮回复]\n\nthird')
    await expect(owner.steerQueued(scope, third.id)).rejects.toThrow('transition_conflict')
  })

  it('never stops the steered message itself when the stopped turn ends before the stop returns', async () => {
    // Codex answers turn/interrupt only after its interrupted event, so the steered message is
    // already sent while Studio is still checking that the old turn exited.
    const provider = adapterFixture()
    let exited: ((state: 'exited') => void) | undefined
    vi.mocked(provider.adapter.inspectExecutionState!).mockImplementation(
      () => new Promise((resolve) => (exited = resolve))
    )
    vi.mocked(provider.adapter.abort).mockImplementation(async () => {
      provider.emit(lifecycle('interrupted', 'turn-1'))
    })
    const owner = queue(provider)
    cleanups.push(() => owner.close())
    owner.enqueue({ ...scope, idempotencyKey: 'one', text: 'first' })
    const second = owner.enqueue({ ...scope, idempotencyKey: 'two', text: 'second' })
    await vi.waitFor(() => expect(provider.send).toHaveBeenCalledTimes(1))
    provider.emit(lifecycle('working', 'turn-1'))
    const steering = owner.steerQueued(scope, second.id)
    await vi.waitFor(() => expect(provider.send).toHaveBeenCalledTimes(2))
    provider.emit(lifecycle('working', 'turn-2'))
    await vi.waitFor(() => expect(exited).toBeDefined())
    exited?.('exited')
    await steering
    const steered = owner.list(scope).items.find((item) => item.id === second.id)
    expect(steered?.status).toBe('working')
    expect(steered?.cancellationSource).toBeUndefined()
    expect(provider.adapter.abort).toHaveBeenCalledTimes(1)
    provider.emit(lifecycle('completed', 'turn-2'))
    await vi.waitFor(() =>
      expect(owner.list(scope).items.find((item) => item.id === second.id)?.status).toBe(
        'completed'
      )
    )
  })

  it('keeps the steered message running when the stop rejects the old send before it returns', async () => {
    // Claude / ACP agents reject the running send inside abort(); the drain then sends the
    // steered message while Studio is still checking the old turn.
    const provider = adapterFixture()
    let rejectSend: ((error: Error) => void) | undefined
    provider.setSend(async (options) => {
      options.beforeSend()
      return new Promise((_resolve, reject) => (rejectSend = reject))
    })
    let exited: ((state: 'exited') => void) | undefined
    vi.mocked(provider.adapter.inspectExecutionState!).mockImplementation(
      () => new Promise((resolve) => (exited = resolve))
    )
    vi.mocked(provider.adapter.abort).mockImplementation(async () => {
      rejectSend?.(new Error('native_cli_turn_interrupted'))
    })
    const owner = queue(provider)
    cleanups.push(() => owner.close())
    owner.enqueue({ ...scope, idempotencyKey: 'one', text: 'first' })
    const second = owner.enqueue({ ...scope, idempotencyKey: 'two', text: 'second' })
    await vi.waitFor(() => expect(provider.send).toHaveBeenCalledTimes(1))
    provider.emit(lifecycle('working', 'turn-1'))
    provider.setSend(async (options) => {
      options.beforeSend()
      return { turnId: 'turn-2' }
    })
    const steering = owner.steerQueued(scope, second.id)
    await vi.waitFor(() => expect(provider.send).toHaveBeenCalledTimes(2))
    await vi.waitFor(() => expect(exited).toBeDefined())
    exited?.('exited')
    await steering
    const steered = owner.list(scope).items.find((item) => item.id === second.id)
    expect(steered?.status).not.toBe('interrupted')
    expect(steered?.cancellationSource).toBeUndefined()
    expect(owner.list(scope).items.find((item) => item.text === 'first')?.status).toBe(
      'interrupted'
    )
  })

  it('sends a steered message even when the stopped turn flushed a late working event', async () => {
    const provider = adapterFixture()
    const owner = queue(provider)
    cleanups.push(() => owner.close())
    owner.enqueue({ ...scope, idempotencyKey: 'one', text: 'first' })
    const second = owner.enqueue({ ...scope, idempotencyKey: 'two', text: 'second' })
    await vi.waitFor(() => expect(provider.send).toHaveBeenCalledTimes(1))
    provider.emit(lifecycle('working', 'turn-1'))
    // The killed CLI flushes a working event under an id the queue never assigned, then exits
    // without a terminal event; the queue records it as outside work.
    provider.emit(lifecycle('working', 'stray-turn'))
    provider.emit(lifecycle('interrupted', 'turn-1'))
    await owner.steerQueued(scope, second.id)
    await vi.waitFor(() => expect(provider.send).toHaveBeenCalledTimes(2))
    expect(provider.send.mock.calls[1]?.[1]).toBe('second')
    // A further late event from the stopped turn does not block the session again.
    provider.emit(lifecycle('working', 'stray-turn'))
    expect(owner.list(scope).blockedReason).toBeUndefined()
  })

  it('settles a turn Studio stopped even when the provider rejects the send without proof', async () => {
    const provider = adapterFixture()
    let rejectSend: ((error: Error) => void) | undefined
    provider.setSend(async (options) => {
      options.beforeSend()
      return new Promise((_resolve, reject) => {
        rejectSend = reject
      })
    })
    vi.mocked(provider.adapter.abort).mockImplementation(async () => {
      rejectSend?.(new Error('native_cli_turn_interrupted'))
    })
    const owner = queue(provider)
    cleanups.push(() => owner.close())
    owner.enqueue({ ...scope, idempotencyKey: 'one', text: 'first' })
    const second = owner.enqueue({ ...scope, idempotencyKey: 'two', text: 'second' })
    await vi.waitFor(() => expect(provider.send).toHaveBeenCalledTimes(1))
    provider.setSend(async (options) => {
      options.beforeSend()
      return { turnId: 'turn-2' }
    })
    await owner.steerQueued(scope, second.id)
    await vi.waitFor(() => expect(provider.send).toHaveBeenCalledTimes(2))
    expect(provider.send.mock.calls[1]?.[1]).toMatch(/^\[用户中断了上一轮回复\][^\n]*\n\nsecond$/)
    expect(owner.list(scope).items.find((item) => item.text === 'first')?.status).toBe(
      'interrupted'
    )
  })
  it('sends the steered message when the stop rejects the send and its exit cannot be proven', async () => {
    // Claude's abort rejects the running send synchronously with a plain error, and its process
    // check only knows the turn id after the turn ends, so the stop is never "proven exited".
    const provider = adapterFixture()
    vi.mocked(provider.adapter.inspectExecutionState!).mockResolvedValue('unverifiable')
    let rejectSend: ((error: Error) => void) | undefined
    provider.setSend(async (options) => {
      options.beforeSend()
      return new Promise((_resolve, reject) => {
        rejectSend = reject
      })
    })
    vi.mocked(provider.adapter.abort).mockImplementation(async () => {
      rejectSend?.(new Error('native_cli_turn_interrupted'))
    })
    const owner = queue(provider)
    cleanups.push(() => owner.close())
    owner.enqueue({ ...scope, idempotencyKey: 'one', text: 'first' })
    const second = owner.enqueue({ ...scope, idempotencyKey: 'two', text: 'second' })
    await vi.waitFor(() => expect(provider.send).toHaveBeenCalledTimes(1))
    provider.setSend(async (options) => {
      options.beforeSend()
      return { turnId: 'turn-2' }
    })
    await owner.steerQueued(scope, second.id)
    await vi.waitFor(() => expect(provider.send).toHaveBeenCalledTimes(2))
    expect(provider.send.mock.calls[1]?.[1]).toMatch(/\n\nsecond$/)
    const first = owner.list(scope).items.find((item) => item.text === 'first')
    expect(first?.status).toBe('interrupted')
    expect(owner.listUnknownManagedRequests()).toEqual([])
  })
  it('steers while the stopped reply is still winding down without a failure or review', async () => {
    const provider = adapterFixture()
    vi.mocked(provider.adapter.inspectExecutionState!).mockResolvedValue('live')
    let rejectSend: ((error: Error) => void) | undefined
    provider.setSend(async (options) => {
      options.beforeSend()
      return new Promise((_resolve, reject) => {
        rejectSend = reject
      })
    })
    const owner = queue(provider)
    cleanups.push(() => owner.close())
    owner.enqueue({ ...scope, idempotencyKey: 'one', text: 'first' })
    const second = owner.enqueue({ ...scope, idempotencyKey: 'two', text: 'second' })
    await vi.waitFor(() => expect(provider.send).toHaveBeenCalledTimes(1))
    await owner.steerQueued(scope, second.id)
    expect(owner.listUnknownManagedRequests()).toEqual([])
    provider.setSend(async (options) => {
      options.beforeSend()
      return { turnId: 'turn-2' }
    })
    rejectSend?.(new Error('provider_stream_closed'))
    await vi.waitFor(() => expect(provider.send).toHaveBeenCalledTimes(2))
    expect(provider.send.mock.calls[1]?.[1]).toMatch(/^\[用户中断了上一轮回复\][^\n]*\n\nsecond$/)
    const first = owner.list(scope).items.find((item) => item.text === 'first')
    expect(first?.status).toBe('interrupted')
    expect(first?.errorCode).toBeUndefined()
    expect(owner.listUnknownManagedRequests()).toEqual([])
  })
  it.each(['unverifiable', 'live'] as const)(
    'deleting an unconfirmed message releases the chat unless its execution is live (%s)',
    async (state) => {
      const provider = adapterFixture()
      vi.mocked(provider.adapter.inspectExecutionState!).mockResolvedValue(state)
      provider.setSend(async (options) => {
        options.beforeSend()
        throw new Error('provider_connection_lost')
      })
      const owner = queue(provider)
      cleanups.push(() => owner.close())
      const first = owner.enqueue({ ...scope, idempotencyKey: 'one', text: 'first' })
      await vi.waitFor(() => expect(owner.list(scope).items[0]?.status).toBe('unknown'))
      provider.setSend(async (options) => {
        options.beforeSend()
        return { turnId: 'turn-2' }
      })
      owner.enqueue({ ...scope, idempotencyKey: 'two', text: 'second' })
      const resolved = await owner.resolveUnknown(scope, first.id, 'interrupted')
      expect(resolved.status).toBe(state === 'live' ? 'unknown' : 'interrupted')
      if (state === 'live') {
        await new Promise((resolve) => setImmediate(resolve))
        expect(provider.send).toHaveBeenCalledTimes(1)
        return
      }
      await vi.waitFor(() => expect(provider.send).toHaveBeenCalledTimes(2))
      expect(provider.send.mock.calls[1]?.[1]).toBe('second')
    }
  )
  it('steers past a reply Studio could not confirm instead of waiting for review', async () => {
    const provider = adapterFixture()
    provider.setSend(async (options) => {
      options.beforeSend()
      throw new Error('provider_connection_lost')
    })
    const owner = queue(provider)
    cleanups.push(() => owner.close())
    owner.enqueue({ ...scope, idempotencyKey: 'one', text: 'first' })
    await vi.waitFor(() =>
      expect(owner.list(scope).items.find((item) => item.text === 'first')?.status).toBe('unknown')
    )
    const second = owner.enqueue({ ...scope, idempotencyKey: 'two', text: 'second' })
    provider.setSend(async (options) => {
      options.beforeSend()
      return { turnId: 'turn-2' }
    })
    await owner.steerQueued(scope, second.id)
    await vi.waitFor(() => expect(provider.send).toHaveBeenCalledTimes(2))
    expect(provider.send.mock.calls[1]?.[1]).toBe('second')
    expect(owner.list(scope).items.find((item) => item.text === 'first')?.status).toBe(
      'interrupted'
    )
  })
})
