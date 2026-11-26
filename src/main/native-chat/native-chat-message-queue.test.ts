import { mkdtempSync, rmSync } from 'node:fs'
import { NativeSessionTurnInterruptedError } from '../native-session/native-session-turn-interruption'
import { AcpRequestError } from '../native-session/acp-json-rpc-connection'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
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
import {
  NativeChatMessageQueueStore,
  nativeChatQueueScopeKey
} from './native-chat-message-queue-store'
import { NativeChatMessageQueue } from './native-chat-message-queue'
import { NativeSessionAdapterRegistry } from '../native-session/native-session-adapter-registry'
import { studioDiagnosticRef } from '../observability/studio-diagnostic-fields'
import { _resetTracerForTests, setActiveSink } from '../observability/tracer'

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

type CapturedSpan = {
  name?: unknown
  attributes?: Record<string, unknown>
  exit?: { _tag?: unknown; cause?: unknown }
}

function captureSpans(): CapturedSpan[] {
  const records: CapturedSpan[] = []
  setActiveSink({
    push: (record) => {
      if (record && typeof record === 'object' && !Array.isArray(record)) {
        records.push(record)
      }
    },
    flush: () => {},
    close: () => {}
  })
  return records
}

function queueSendSpan(records: CapturedSpan[], itemId: string): CapturedSpan | undefined {
  return records.find(
    (record) =>
      record.name === 'native_chat.send' &&
      record.attributes?.queue_ref === studioDiagnosticRef(itemId)
  )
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
    workingFolderExists?: (path: string) => Promise<boolean>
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

describe('native chat durable message queue', () => {
  it('persists only the exact durable-history final identity across queue restart', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'native-final-receipt-'))
    cleanups.push(() => rmSync(directory, { recursive: true, force: true }))
    const provider = adapterFixture()
    Object.assign(provider.adapter, { turnCorrelation: 'durable_history' })
    provider.adapter.sendWithReceipt = async (...args) => {
      const result = await provider.adapter.send(...args)
      if (!result) {
        throw new Error('missing fixture receipt')
      }
      return result
    }
    const path = join(directory, 'queue.sqlite')
    const owner = queue(provider, path)
    cleanups.push(() => owner.close())
    const item = owner.enqueue({ ...scope, idempotencyKey: 'original', text: 'whole film' })
    await vi.waitFor(() => expect(owner.list(scope).items[0]?.turnId).toBe('turn-1'))
    const final = {
      ...lifecycle('completed', 'turn-1'),
      message: {
        id: 'turn-1:row:14',
        role: 'assistant',
        turnId: 'turn-1',
        blocks: [{ type: 'text', text: 'final' }],
        source: 'transcript',
        timestamp: null
      }
    } satisfies NativeSessionEvent
    provider.emit({ ...final, lifecycle: { state: 'working', turnId: 'turn-1', timestamp: null } })
    expect(owner.list(scope).items[0]?.finalMessageId).toBeUndefined()
    provider.emit({ ...final, correlation: 'session' })
    expect(owner.list(scope).items[0]?.status).toBe('completed')
    expect(owner.list(scope).items[0]?.finalMessageId).toBeUndefined()
    owner.close()
    const resumed = queue(provider, path)
    cleanups.push(() => resumed.close())
    const second = resumed.enqueue({ ...scope, idempotencyKey: 'verified', text: 'whole film' })
    await vi.waitFor(() => expect(resumed.list(scope).items[1]?.turnId).toBe('turn-2'))
    provider.emit({
      ...final,
      lifecycle: { state: 'completed', turnId: 'unrelated', timestamp: null }
    })
    expect(resumed.list(scope).items[1]?.finalMessageId).toBeUndefined()
    provider.emit({
      ...final,
      lifecycle: { state: 'completed', turnId: 'turn-2', timestamp: null },
      message: { ...final.message, id: 'turn-2:row:20', turnId: 'turn-2' }
    })
    resumed.close()
    const cold = queue(provider, path)
    cleanups.push(() => cold.close())
    expect(
      cold.list(scope).items.find((entry) => entry.id === item.id)?.finalMessageId
    ).toBeUndefined()
    expect(cold.list(scope).items.find((entry) => entry.id === second.id)).toMatchObject({
      status: 'completed',
      turnId: 'turn-2',
      finalMessageId: 'turn-2:row:20'
    })
  })

  it.each(['claude', 'codex', 'grok', 'hermes', 'openclaw', 'opencode', 'workbuddy'] as const)(
    'preserves a proven native terminal failure for %s',
    async (agent) => {
      const provider = adapterFixture()
      const selected = { ...binding, agent }
      const owner = queue(provider, ':memory:', { adapters: new Map([[agent, provider.adapter]]) })
      try {
        owner.enqueue({
          ...scope,
          binding: selected,
          idempotencyKey: 'native-failure',
          text: 'request'
        })
        await vi.waitFor(() => expect(provider.send).toHaveBeenCalledTimes(1))
        provider.emit({
          binding: selected,
          terminalFailure: true,
          error: 'native failure',
          lifecycle: { state: 'interrupted', turnId: 'turn-1', timestamp: Date.now() }
        })
        expect(owner.list({ ...scope, binding: selected }).items[0]).toMatchObject({
          status: 'failed'
        })
      } finally {
        owner.close()
      }
    }
  )
  it('continues FIFO work when the provider is registered after the queue starts', async () => {
    const provider = adapterFixture()
    const registry = new NativeSessionAdapterRegistry()
    const owner = queue(provider, ':memory:', { adapters: registry })
    try {
      registry.register('grok', provider.adapter)
      owner.enqueue({ ...scope, idempotencyKey: 'late-first', text: 'first' })
      owner.enqueue({ ...scope, idempotencyKey: 'late-second', text: 'second' })
      await vi.waitFor(() => expect(provider.send).toHaveBeenCalledTimes(1))
      provider.emit(lifecycle('working', 'turn-1'))
      provider.emit(lifecycle('completed', 'turn-1'))
      await vi.waitFor(() => expect(provider.send).toHaveBeenCalledTimes(2))
      expect(provider.send.mock.calls[1]?.[1]).toBe('second')
    } finally {
      owner.close()
      await registry.close()
    }
  })
  it('fails before sending when the working folder is gone, with a reason of its own', async () => {
    const provider = adapterFixture()
    const owner = queue(provider, ':memory:', { workingFolderExists: async () => false })
    cleanups.push(() => owner.close())
    owner.enqueue({ ...scope, idempotencyKey: 'gone', text: 'hello' })
    await vi.waitFor(() =>
      expect(owner.list(scope).items[0]).toMatchObject({
        status: 'failed',
        failureKind: 'not_sent',
        errorCode: 'native_working_folder_missing'
      })
    )
    expect(provider.send).not.toHaveBeenCalled()
  })
  it('serializes rapid submissions and dispatches the next only after an exact terminal event', async () => {
    const provider = adapterFixture()
    const owner = queue(provider)
    cleanups.push(() => owner.close())
    owner.enqueue({ ...scope, idempotencyKey: 'one', text: 'first' })
    owner.enqueue({ ...scope, idempotencyKey: 'two', text: 'second' })
    await vi.waitFor(() => expect(provider.send).toHaveBeenCalledTimes(1))
    provider.emit(lifecycle('working', 'turn-1'))
    provider.emit(lifecycle('completed', 'another-turn'))
    await Promise.resolve()
    expect(provider.send).toHaveBeenCalledTimes(1)
    provider.emit(lifecycle('completed', 'turn-1'))
    await vi.waitFor(() => expect(provider.send).toHaveBeenCalledTimes(2))
    expect(provider.send.mock.calls[1]?.[1]).toBe('second')
  })

  it('blocks behind external Room work and persists an unknown blocker across restart', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'native-chat-queue-'))
    cleanups.push(() => rmSync(directory, { recursive: true, force: true }))
    const databasePath = join(directory, 'queue.sqlite')
    const provider = adapterFixture()
    const first = queue(provider, databasePath)
    provider.emit(lifecycle('working', 'room-turn'))
    first.enqueue({ ...scope, idempotencyKey: 'queued', text: 'after room' })
    await Promise.resolve()
    expect(provider.send).not.toHaveBeenCalled()
    expect(first.list(scope).blockedReason).toBe('external_working')
    first.close()
    const second = queue(provider, databasePath)
    cleanups.push(() => second.close())
    await Promise.resolve()
    expect(provider.send).not.toHaveBeenCalled()
    expect(second.list(scope).blockedReason).toBe('external_unknown')
  })

  it('never replays a provider-submitted item after restart without a terminal receipt', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'native-chat-queue-'))
    cleanups.push(() => rmSync(directory, { recursive: true, force: true }))
    const databasePath = join(directory, 'queue.sqlite')
    const provider = adapterFixture()
    const first = queue(provider, databasePath)
    first.enqueue({ ...scope, idempotencyKey: 'submitted', text: 'once' })
    await vi.waitFor(() => expect(provider.send).toHaveBeenCalledTimes(1))
    provider.emit(lifecycle('working', 'turn-1'))
    first.close()
    const second = queue(provider, databasePath)
    cleanups.push(() => second.close())
    await Promise.resolve()
    expect(provider.send).toHaveBeenCalledTimes(1)
    expect(second.list(scope).items[0]).toMatchObject({
      status: 'unknown',
      errorCode: 'native_chat_queue_restart_unknown'
    })
  })

  it.each([true, false])(
    'settles an interrupted terminal error only with a matching receipt (%s)',
    async (matchingReceipt) => {
      const provider = adapterFixture()
      const owner = queue({
        ...provider,
        adapter: {
          ...provider.adapter,
          sendWithReceipt: provider.send,
          exactSessionTurn: true
        }
      })
      cleanups.push(() => owner.close())
      provider.setSend(async (options) => {
        options.beforeSend()
        provider.emit(lifecycle('interrupted', matchingReceipt ? 'cancelled-turn' : 'other-turn'))
        throw new NativeSessionTurnInterruptedError('native turn interrupted', 'cancelled-turn')
      })
      owner.enqueue({ ...scope, idempotencyKey: 'cancelled', text: 'cancel this turn' })
      await vi.waitFor(() =>
        expect(owner.list(scope).items[0]?.status).toBe(matchingReceipt ? 'interrupted' : 'unknown')
      )
      expect(provider.send).toHaveBeenCalledOnce()
    }
  )

  it('records a turn the agent answered with an error as a failure, not an outcome to review', async () => {
    const provider = adapterFixture()
    const owner = queue({
      ...provider,
      adapter: { ...provider.adapter, sendWithReceipt: provider.send, exactSessionTurn: true }
    })
    cleanups.push(() => owner.close())
    provider.setSend(async (options) => {
      options.beforeSend()
      throw new AcpRequestError('Internal error:\n  admitted_turn_failed')
    })
    owner.enqueue({ ...scope, idempotencyKey: 'answered', text: 'first' })
    owner.enqueue({ ...scope, idempotencyKey: 'follow-up', text: 'carry on' })
    await vi.waitFor(() =>
      expect(owner.list(scope).items[0]).toMatchObject({
        status: 'failed',
        failureKind: 'execution',
        errorDetail: 'Internal error: admitted_turn_failed'
      })
    )
    // No external review, and the stopped run does not hold the follow-up that carries it on.
    expect(owner.list(scope).blockedReason).toBeUndefined()
    await vi.waitFor(() => expect(provider.send).toHaveBeenCalledTimes(2))
    expect(provider.send.mock.calls[1]?.[1]).toBe('carry on')
  })

  it.each(['completed', 'interrupted'] as const)(
    'releases later work after an unknown item is confirmed %s',
    async (resolution) => {
      const provider = adapterFixture(false)
      provider.setSend(async () => {
        throw new Error('provider_result_unknown')
      })
      const owner = queue(provider)
      cleanups.push(() => owner.close())
      const first = owner.enqueue({ ...scope, idempotencyKey: 'first', text: 'first' })
      owner.enqueue({ ...scope, idempotencyKey: 'second', text: 'second' })
      await vi.waitFor(() => expect(owner.list(scope).items[0]?.status).toBe('unknown'))
      expect(provider.send).toHaveBeenCalledTimes(1)
      provider.adapter.inspectExecutionState = vi.fn().mockResolvedValue('exited')
      provider.setSend(async (options) => {
        options.beforeSend()
        return { turnId: 'turn-second' }
      })
      expect((await owner.resolveUnknown(scope, first.id, resolution)).status).toBe(resolution)
      await vi.waitFor(() => expect(provider.send).toHaveBeenCalledTimes(2))
      expect(provider.send.mock.calls[1]?.[1]).toBe('second')
    }
  )

  it('keeps an external unknown blocker until explicit idle reconciliation', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'native-chat-queue-'))
    cleanups.push(() => rmSync(directory, { recursive: true, force: true }))
    const databasePath = join(directory, 'queue.sqlite')
    const provider = adapterFixture()
    const owner = queue(provider, databasePath)
    provider.emit(lifecycle('working', 'external-turn'))
    owner.enqueue({ ...scope, idempotencyKey: 'waiting', text: 'later' })
    expect(owner.list(scope).blockedReason).toBe('external_working')
    owner.close()
    const next = queue(provider, databasePath)
    cleanups.push(() => next.close())
    expect(next.list(scope).blockedReason).toBe('external_unknown')
    expect(provider.send).not.toHaveBeenCalled()
    provider.adapter.inspectExecutionState = vi.fn().mockResolvedValue('exited')
    await next.resolveExternalUnknown(scope)
    await vi.waitFor(() => expect(provider.send).toHaveBeenCalledTimes(1))
  })

  it('retains a guarded pre-send failure for explicit retry and preserves FIFO', async () => {
    const provider = adapterFixture()
    provider.setSend(async () => {
      throw new Error('provider_preflight_failed')
    })
    const owner = queue(provider)
    cleanups.push(() => owner.close())
    const first = owner.enqueue({ ...scope, idempotencyKey: 'one', text: 'first' })
    owner.enqueue({ ...scope, idempotencyKey: 'two', text: 'second' })
    await vi.waitFor(() => expect(owner.list(scope).items[0]?.status).toBe('failed'))
    expect(provider.send).toHaveBeenCalledTimes(1)
    provider.setSend(async (options) => {
      options.beforeSend()
      return { turnId: 'turn-retry' }
    })
    owner.retryFailed(scope, first.id)
    await vi.waitFor(() => expect(provider.send).toHaveBeenCalledTimes(2))
    provider.emit(lifecycle('completed', 'turn-retry'))
    await vi.waitFor(() => expect(provider.send).toHaveBeenCalledTimes(3))
    expect(provider.send.mock.calls[2]?.[1]).toBe('second')
  })

  it('records an attachment validation failure without exposing attachment paths', async () => {
    const spans = captureSpans()
    const provider = adapterFixture()
    Object.assign(provider.adapter, {
      attachmentInput: {
        image: 'none',
        file: 'local_path_reference',
        directory: 'local_path_reference'
      }
    })
    const owner = queue(provider)
    cleanups.push(() => owner.close())
    const item = owner.enqueue({
      ...scope,
      idempotencyKey: 'attachment-failure',
      text: 'inspect image',
      attachments: [{ kind: 'image', path: '/private/image.png', mimeType: 'image/png' }]
    })

    await vi.waitFor(() => expect(owner.list(scope).items[0]?.status).toBe('failed'))
    expect(queueSendSpan(spans, item.id)).toMatchObject({
      attributes: {
        phase: 'attachment_validation',
        error_code: 'native_chat_attachment_provider_unsupported'
      },
      exit: { _tag: 'Failure', cause: 'native_chat_attachment_provider_unsupported' }
    })
    expect(JSON.stringify(spans)).not.toContain('/private/image.png')
  })

  it.each([
    {
      name: 'before the send gate',
      expectedStatus: 'failed',
      expectedPhase: 'adapter_before_send',
      send: async () => {
        throw new Error('api_key: private-before-send')
      }
    },
    {
      name: 'after the send gate',
      expectedStatus: 'unknown',
      expectedPhase: 'adapter_after_send',
      send: async (options: NativeSessionSendOptions) => {
        options.beforeSend()
        throw new Error('api_key: private-after-send')
      }
    }
  ])('records a bounded adapter failure $name', async ({ expectedPhase, expectedStatus, send }) => {
    const spans = captureSpans()
    const provider = adapterFixture()
    provider.setSend(send)
    const owner = queue(provider)
    cleanups.push(() => owner.close())
    const item = owner.enqueue({ ...scope, idempotencyKey: expectedPhase, text: 'send' })

    await vi.waitFor(() => expect(owner.list(scope).items[0]?.status).toBe(expectedStatus))
    expect(queueSendSpan(spans, item.id)).toMatchObject({
      attributes: {
        phase: expectedPhase,
        error_code: 'native_chat_queue_dispatch_failed'
      },
      exit: { _tag: 'Failure', cause: 'native_chat_queue_dispatch_failed' }
    })
    expect(JSON.stringify(spans)).not.toContain('private-')
  })

  it('records missing turn receipts at receipt validation', async () => {
    const spans = captureSpans()
    const provider = adapterFixture()
    provider.setSend(async (options) => {
      options.beforeSend()
      return { turnId: '' }
    })
    const owner = queue(provider)
    cleanups.push(() => owner.close())
    const item = owner.enqueue({ ...scope, idempotencyKey: 'missing-receipt', text: 'send' })

    await vi.waitFor(() => expect(owner.list(scope).items[0]?.status).toBe('unknown'))
    expect(queueSendSpan(spans, item.id)).toMatchObject({
      attributes: {
        phase: 'receipt_validation',
        error_code: 'native_chat_queue_turn_receipt_missing'
      },
      exit: { _tag: 'Failure', cause: 'native_chat_queue_turn_receipt_missing' }
    })
  })

  it('retains executed failures and admits only one explicit successor per failed item', async () => {
    const provider = adapterFixture()
    const owner = queue(provider)
    cleanups.push(() => owner.close())
    const first = owner.enqueue({
      ...scope,
      idempotencyKey: 'failed-execution',
      text: 'may have side effects'
    })
    await vi.waitFor(() => expect(owner.list(scope).items[0]?.turnId).toBe('turn-1'))
    provider.emit({
      ...lifecycle('completed', 'turn-1'),
      terminalFailure: true,
      error: 'execution_failed',
      artifactRefs: [
        {
          schemaVersion: 1,
          kind: 'provider_artifact',
          refId: 'result',
          scope: { kind: 'system', id: 'provider' },
          uri: 'file:///tmp/result',
          mediaType: 'text/plain'
        }
      ]
    })
    const failed = owner.list(scope).items[0]!
    expect(() => owner.retryFailed(scope, first.id)).toThrow('requires_new_attempt')
    const retry = owner.retryFailed(scope, first.id, 'new_attempt')
    expect(retry.id).not.toBe(first.id)
    expect(retry).toMatchObject({ retryOfItemId: first.id })
    expect(owner.retryFailed(scope, first.id, 'new_attempt').id).toBe(retry.id)
    await vi.waitFor(() => expect(provider.send).toHaveBeenCalledTimes(2))
    expect(owner.list(scope).items.find((item) => item.id === first.id)).toEqual(failed)
    expect(owner.list(scope).items.find((item) => item.id === retry.id)).toMatchObject({
      turnId: 'turn-2'
    })
    expect(() => owner.retryFailed(scope, retry.id, 'new_attempt')).toThrow('transition_conflict')
    await owner.abortItem(scope, retry.id)
    expect(provider.adapter.abort).toHaveBeenCalledWith(binding)
    expect(owner.list(scope).items.find((item) => item.id === first.id)).toEqual(failed)
    expect(provider.send).toHaveBeenCalledTimes(2)
    provider.emit({
      ...lifecycle('completed', 'turn-2'),
      terminalFailure: true,
      error: 'second_failed'
    })
    expect(owner.retryFailed(scope, first.id, 'new_attempt').id).toBe(retry.id)
    expect(provider.send).toHaveBeenCalledTimes(2)
    const third = owner.retryFailed(scope, retry.id, 'new_attempt')
    expect(third.retryOfItemId).toBe(retry.id)
    expect(owner.retryFailed(scope, retry.id, 'new_attempt').id).toBe(third.id)
    await vi.waitFor(() => expect(provider.send).toHaveBeenCalledTimes(3))
  })

  it('freezes an unguarded send error as unknown and refuses evidence-free retry', async () => {
    const provider = adapterFixture(false)
    provider.setSend(async () => {
      throw new Error('provider_result_unknown')
    })
    const owner = queue(provider)
    cleanups.push(() => owner.close())
    const item = owner.enqueue({ ...scope, idempotencyKey: 'one', text: 'first' })
    await vi.waitFor(() => expect(owner.list(scope).items[0]?.status).toBe('unknown'))
    expect(() => owner.retryFailed(scope, item.id)).toThrow('transition_conflict')
    expect(() => owner.retryFailed(scope, item.id, 'new_attempt')).toThrow('transition_conflict')
    expect(provider.send).toHaveBeenCalledTimes(1)
  })

  it('validates scope for cancellation and rejects overflow without dropping an item', async () => {
    const provider = adapterFixture()
    provider.emit(lifecycle('working', 'external'))
    const owner = queue(provider, ':memory:', { maxOpenItemsPerScope: 1 })
    cleanups.push(() => owner.close())
    const item = owner.enqueue({ ...scope, idempotencyKey: 'one', text: 'first' })
    expect(() =>
      owner.cancelQueued(
        { hostKey: 'local', binding: { ...binding, sessionId: 'another-session' } },
        item.id
      )
    ).toThrow('scope_conflict')
    expect(() => owner.enqueue({ ...scope, idempotencyKey: 'two', text: 'second' })).toThrow(
      'capacity_exceeded'
    )
    expect(owner.list(scope).items).toHaveLength(1)
  })

  it('still cancels queued and pre-send failed items through the queue owner', async () => {
    const provider = adapterFixture()
    const owner = queue(provider)
    cleanups.push(() => owner.close())
    provider.emit(lifecycle('working', 'external'))
    const queued = owner.enqueue({ ...scope, idempotencyKey: 'queued', text: 'queued' })
    expect(owner.cancelQueued(scope, queued.id, 'operator')).toMatchObject({
      status: 'cancelled',
      cancellationSource: 'operator'
    })
    expect(owner.list(scope).items.find((item) => item.id === queued.id)?.cancellationSource).toBe(
      'operator'
    )
    provider.emit(lifecycle('completed', 'external'))
    provider.setSend(async () => {
      throw new Error('native_session_not_ready')
    })
    const notSent = owner.enqueue({ ...scope, idempotencyKey: 'not-sent', text: 'not sent' })
    await vi.waitFor(() =>
      expect(owner.list(scope).items.find((item) => item.id === notSent.id)?.failureKind).toBe(
        'not_sent'
      )
    )
    expect(owner.cancelQueued(scope, notSent.id, 'workflow')).toMatchObject({
      status: 'cancelled',
      cancellationSource: 'workflow'
    })
    expect(provider.send).toHaveBeenCalledTimes(1)
  })

  it('deduplicates one client request and rejects changed payload under the same identity', async () => {
    const provider = adapterFixture()
    provider.emit(lifecycle('working', 'external'))
    const owner = queue(provider)
    cleanups.push(() => owner.close())
    const first = owner.enqueue({ ...scope, idempotencyKey: 'stable', text: 'same' })
    expect(owner.enqueue({ ...scope, idempotencyKey: 'stable', text: 'same' }).id).toBe(first.id)
    expect(() => owner.enqueue({ ...scope, idempotencyKey: 'stable', text: 'changed' })).toThrow(
      'idempotency_conflict'
    )
    expect(owner.list(scope).items).toHaveLength(1)
  })

  it('publishes scoped snapshots and forwards validated attachments at dispatch', async () => {
    const provider = adapterFixture()
    const validate = vi.fn(async (input) => NativeSessionAttachmentsSchema.parse(input))
    const owner = new NativeChatMessageQueue({
      databasePath: ':memory:',
      adapters: new Map([['grok', provider.adapter]]),
      validateAttachments: validate
    })
    cleanups.push(() => owner.close())
    const listener = vi.fn()
    const unsubscribe = owner.subscribe(scope, listener)
    const attachments = [{ kind: 'file' as const, path: '/workspace/input.txt', name: 'input.txt' }]
    owner.enqueue({ ...scope, idempotencyKey: 'attachment', text: 'inspect', attachments })
    await vi.waitFor(() => expect(provider.send).toHaveBeenCalledTimes(1))
    expect(validate).toHaveBeenCalledWith(attachments)
    expect(provider.send.mock.calls[0]?.[2]).toMatchObject({ attachments })
    expect(listener).toHaveBeenCalledWith(expect.objectContaining({ items: expect.any(Array) }))
    unsubscribe()
  })

  it('accepts an image-only queued turn', async () => {
    const provider = adapterFixture()
    const owner = new NativeChatMessageQueue({
      databasePath: ':memory:',
      adapters: new Map([['grok', provider.adapter]]),
      validateAttachments: async (input) => NativeSessionAttachmentsSchema.parse(input)
    })
    cleanups.push(() => owner.close())
    owner.enqueue({
      ...scope,
      idempotencyKey: 'image-only',
      text: '',
      attachments: [{ kind: 'image', path: '/workspace/image.png', mimeType: 'image/png' }]
    })
    await vi.waitFor(() => expect(provider.send).toHaveBeenCalledOnce())
    expect(provider.send.mock.calls[0]?.[1]).toBe('')
  })
})

describe('legacy persisted queue failures', () => {
  it.each(['native_chat_queue_provider_unavailable', 'opaque_legacy_failure'])(
    'keeps the same legacy item retryable with evidence or explicit review: %s',
    async (errorCode) => {
      const directory = mkdtempSync(join(tmpdir(), 'legacy-native-queue-'))
      cleanups.push(() => rmSync(directory, { recursive: true, force: true }))
      const path = join(directory, 'queue.sqlite')
      const store = new NativeChatMessageQueueStore(path)
      const legacy = {
        ...scope,
        id: 'legacy-failure',
        idempotencyKey: 'legacy',
        text: 'original request',
        status: 'failed' as const,
        createdAt: '2026-10-01T00:00:00Z',
        updatedAt: '2026-10-01T00:00:00Z',
        errorCode
      }
      store.insert(nativeChatQueueScopeKey(scope), legacy)
      store.close()
      const provider = adapterFixture()
      const owner = queue(provider, path)
      cleanups.push(() => owner.close())
      expect(provider.send).not.toHaveBeenCalled()
      if (errorCode === 'opaque_legacy_failure') {
        expect(owner.list(scope).items[0]?.failureKind).toBeUndefined()
        expect(() => owner.retryFailed(scope, legacy.id, 'new_attempt')).toThrow(
          'failure_unverifiable'
        )
        await owner.resolveUnknown(scope, legacy.id, 'not_sent')
      }
      expect(owner.list(scope).items[0]).toMatchObject({ id: legacy.id, failureKind: 'not_sent' })
      expect(owner.retryFailed(scope, legacy.id).id).toBe(legacy.id)
      await vi.waitFor(() => expect(provider.send).toHaveBeenCalledTimes(1))
      expect(owner.list(scope).items).toHaveLength(1)
    }
  )
})

describe('capacity after immutable failed attempts', () => {
  it.each([
    { maxOpenItemsPerScope: 1, maxOpenItemsTotal: 10 },
    { maxOpenItemsPerScope: 10, maxOpenItemsTotal: 1 }
  ])('charges only the unresolved attempt under %j', async (limits) => {
    const provider = adapterFixture()
    const owner = queue(provider, ':memory:', limits)
    cleanups.push(() => owner.close())
    for (let index = 0; index < 3; index++) {
      const root = owner.enqueue({ ...scope, idempotencyKey: `round-${index}`, text: 'task' })
      await vi.waitFor(() =>
        expect(owner.list(scope).items.find((item) => item.id === root.id)?.turnId).toBe(
          `turn-${index * 2 + 1}`
        )
      )
      provider.emit({ ...lifecycle('completed', `turn-${index * 2 + 1}`), terminalFailure: true })
      expect(() =>
        owner.enqueue({ ...scope, idempotencyKey: 'overflow', text: 'blocked' })
      ).toThrow('capacity_exceeded')
      const next = owner.retryFailed(scope, root.id, 'new_attempt')
      await vi.waitFor(() =>
        expect(owner.list(scope).items.find((item) => item.id === next.id)?.turnId).toBe(
          `turn-${index * 2 + 2}`
        )
      )
      expect(() =>
        owner.enqueue({ ...scope, idempotencyKey: 'overflow', text: 'blocked' })
      ).toThrow('capacity_exceeded')
      if (limits.maxOpenItemsTotal === 1) {
        expect(() =>
          owner.enqueue({
            hostKey: 'local',
            binding: { ...binding, sessionId: 'other' },
            idempotencyKey: 'other',
            text: 'blocked'
          })
        ).toThrow('capacity_exceeded')
      }
      provider.emit(lifecycle('completed', `turn-${index * 2 + 2}`))
      expect(owner.diagnostics().pending).toBe(0)
      expect(owner.list(scope).items.find((item) => item.id === root.id)?.status).toBe('failed')
    }
    owner.enqueue({ ...scope, idempotencyKey: 'fresh', text: 'new task' })
    await vi.waitFor(() => expect(provider.send).toHaveBeenCalledTimes(7))
    expect(owner.list(scope).items).toHaveLength(7)
  })
})

describe('legacy failure evidence boundaries', () => {
  it.each(['unknown', 'executed'] as const)(
    'does not infer not-sent from a legacy code when state is %s',
    async (state) => {
      const directory = mkdtempSync(join(tmpdir(), 'legacy-queue-negative-'))
      cleanups.push(() => rmSync(directory, { recursive: true, force: true }))
      const path = join(directory, 'queue.sqlite')
      const store = new NativeChatMessageQueueStore(path)
      const item = {
        ...scope,
        id: 'legacy',
        idempotencyKey: 'legacy',
        text: 'original',
        status: state === 'unknown' ? ('unknown' as const) : ('failed' as const),
        ...(state === 'executed' ? { turnId: 'original-turn' } : {}),
        errorCode: 'native_chat_queue_provider_unavailable',
        createdAt: '2026-10-01T00:00:00Z',
        updatedAt: '2026-10-01T00:00:00Z'
      }
      store.insert(nativeChatQueueScopeKey(scope), item)
      store.close()
      const provider = adapterFixture()
      const owner = queue(provider, path)
      cleanups.push(() => owner.close())
      expect(provider.send).not.toHaveBeenCalled()
      if (state === 'unknown') {
        expect(owner.list(scope).items[0]?.failureKind).toBeUndefined()
        expect(() => owner.retryFailed(scope, item.id, 'new_attempt')).toThrow(
          'transition_conflict'
        )
      } else {
        expect(owner.list(scope).items[0]?.failureKind).toBe('execution')
        await expect(owner.resolveUnknown(scope, item.id, 'not_sent')).rejects.toThrow(
          'transition_conflict'
        )
        expect(() => owner.retryFailed(scope, item.id)).toThrow('requires_new_attempt')
        expect(owner.retryFailed(scope, item.id, 'new_attempt').id).not.toBe(item.id)
        await vi.waitFor(() => expect(provider.send).toHaveBeenCalledTimes(1))
        expect(owner.list(scope).items.find((entry) => entry.id === item.id)).toMatchObject({
          status: 'failed',
          turnId: 'original-turn'
        })
      }
    }
  )
})
