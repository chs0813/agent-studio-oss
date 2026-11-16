import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { NativeChatMessageQueue } from './native-chat-message-queue'
import { NativeChatMessageQueueStore } from './native-chat-message-queue-store'
import type {
  NativeSessionAdapter,
  NativeSessionEvent
} from '../../shared/native-session-adapter-types'
import type { NativeChatQueueItem } from '../../shared/native-chat-message-queue'
import { nativeChatQueueScopeKey } from '../../shared/native-chat-message-queue'
import { NATIVE_SESSION_CAPABILITY_PROFILES } from '../../shared/agent-studio/native-session-capability-types'

const directories: string[] = []
const queues: NativeChatMessageQueue[] = []
afterEach(() => {
  for (const queue of queues.splice(0)) {
    queue.close()
  }
  for (const dir of directories.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})
function fixture(turnId: string | undefined = 'original-turn', completedExternal = false) {
  const dir = mkdtempSync(join(tmpdir(), 'native-queue-receipt-'))
  directories.push(dir)
  const databasePath = join(dir, 'queue.sqlite')
  const item: NativeChatQueueItem = {
    id: 'original-item',
    idempotencyKey: 'original-request',
    hostKey: 'local',
    binding: {
      agent: 'codex',
      managedAgentId: 'original-agent',
      sessionId: 'original-thread',
      cwd: '/workspace'
    },
    status: completedExternal ? 'completed' : 'working',
    text: 'original request',
    createdAt: '2026-10-08T00:00:00Z',
    updatedAt: '2026-10-08T00:00:00Z',
    ...(turnId ? { turnId } : {})
  }
  const store = new NativeChatMessageQueueStore(databasePath)
  store.insert(nativeChatQueueScopeKey(item), item)
  if (completedExternal) {
    store.putScopeState(item, 'working', item.updatedAt, turnId)
  }
  store.close()
  const verify = vi.fn().mockResolvedValue({ reply: 'verified result' })
  const send = vi.fn()
  let acceptEvent: ((event: NativeSessionEvent) => void) | undefined
  const adapter: NativeSessionAdapter = {
    capabilities: NATIVE_SESSION_CAPABILITY_PROFILES.codexAppServer,
    supportsSendGuard: true,
    supportsTurnStartReceipt: true,
    verifyDurableTurn: verify,
    resume: vi.fn(),
    send,
    abort: vi.fn(),
    close: vi.fn(),
    onEvent: (listener) => {
      acceptEvent = listener
      return () => {
        acceptEvent = undefined
      }
    }
  }
  const queue = new NativeChatMessageQueue({
    databasePath,
    adapters: new Map([['codex', adapter]])
  })
  queues.push(queue)
  const emit = (state: 'working' | 'completed', turnId: string) =>
    acceptEvent?.({ binding: item.binding, lifecycle: { state, turnId, timestamp: Date.now() } })
  return { queue, item, verify, send, adapter, databasePath, emit }
}

function inspectStore<T>(databasePath: string, read: (store: NativeChatMessageQueueStore) => T) {
  const store = new NativeChatMessageQueueStore(databasePath)
  try {
    return read(store)
  } finally {
    store.close()
  }
}
describe('native queue original receipt recovery', () => {
  it('reviews a managed original receipt without changing its row, draining, resending or clearing a scope', async () => {
    const f = fixture()
    const before = inspectStore(f.databasePath, (store) => store.get(f.item.id))
    expect(f.queue.listUnknownManagedRequests()).toEqual([before])
    const review = await f.queue.reviewManagedRequest({
      managedAgentId: 'original-agent',
      idempotencyKey: 'original-request',
      itemId: f.item.id
    })
    expect(review).toMatchObject({
      provider: 'codex',
      outcome: 'verified',
      replyPreview: expect.any(String)
    })
    expect(inspectStore(f.databasePath, (store) => store.get(f.item.id))).toEqual(before)
    expect(f.send).not.toHaveBeenCalled()
  })

  it('rejects another managed actor before reading private original evidence', async () => {
    const f = fixture()
    await expect(
      f.queue.reviewManagedRequest({
        managedAgentId: 'other',
        idempotencyKey: 'original-request',
        itemId: f.item.id
      })
    ).rejects.toThrow('native_chat_queue_managed_request_owner_mismatch')
    expect(f.verify).not.toHaveBeenCalled()
  })

  it('returns a failed original evidence read as unconfirmed, preserving the original execution state', async () => {
    const f = fixture()
    f.verify.mockRejectedValue(new Error('original receipt reader unavailable'))
    const before = inspectStore(f.databasePath, (store) => store.get(f.item.id))
    expect(
      await f.queue.reviewManagedRequest({
        managedAgentId: 'original-agent',
        idempotencyKey: 'original-request',
        itemId: f.item.id
      })
    ).toMatchObject({
      outcome: 'unconfirmed',
      readError: 'original_owner_read_failed',
      replyPreview: null
    })
    expect(inspectStore(f.databasePath, (store) => store.get(f.item.id))).toEqual(before)
    expect(f.send).not.toHaveBeenCalled()
  })
  it('retains a new live turn delivered while the old completed proof is being verified', async () => {
    const f = fixture('original-turn', true)
    f.verify.mockImplementation(async () => {
      f.emit('working', 'new-external-turn')
      return { reply: 'verified old result' }
    })
    await f.queue.reconcileManagedRequest('original-agent', 'original-request')
    expect(f.queue.list(f.item).blockedReason).toBe('external_working')
    f.emit('completed', 'original-turn')
    expect(f.queue.list(f.item).blockedReason).toBe('external_working')
    f.emit('completed', 'new-external-turn')
    expect(f.queue.list(f.item).blockedReason).toBeUndefined()
    expect(f.queue.list(f.item).items).toEqual([f.item])
    expect(f.send).not.toHaveBeenCalled()
  })
  it('ignores a late working event for a queue turn already proven completed', async () => {
    const f = fixture('original-turn', true)
    await f.queue.reconcileManagedRequest('original-agent', 'original-request')
    f.emit('working', 'original-turn')
    expect(f.queue.list(f.item).blockedReason).toBeUndefined()
    expect(f.queue.list(f.item).items).toEqual([f.item])
    expect(f.send).not.toHaveBeenCalled()
  })
  it('clears the matching external gate when the owned active turn completes', () => {
    const f = fixture()
    inspectStore(f.databasePath, (store) => {
      store.put(f.item)
      store.putScopeState(f.item, 'working', f.item.updatedAt, f.item.turnId)
    })
    f.emit('completed', 'original-turn')
    expect(f.queue.list(f.item).blockedReason).toBeUndefined()
    expect(f.queue.list(f.item).items[0]?.status).toBe('completed')
    expect(f.send).not.toHaveBeenCalled()
  })
  it('releases the exact restarted external turn without rewriting its completed queue item', async () => {
    const f = fixture('original-turn', true)
    expect(f.queue.list(f.item).blockedReason).toBe('external_unknown')
    expect(await f.queue.reconcileManagedRequest('original-agent', 'original-request')).toEqual(
      f.item
    )
    expect(f.queue.list(f.item).blockedReason).toBeUndefined()
    expect(f.verify).toHaveBeenCalledExactlyOnceWith(f.item.binding, f.item.turnId, f.item.text)
    expect(f.send).not.toHaveBeenCalled()
  })
  it.each(['different turn', 'missing receipt', 'terminal failure', 'unsupported'])(
    'keeps the completed item and external gate for %s',
    async (reason) => {
      const f = fixture('original-turn', true)
      if (reason === 'different turn') {
        inspectStore(f.databasePath, (store) =>
          store.putScopeState(f.item, 'unknown', f.item.updatedAt, 'another-turn')
        )
      }
      if (reason === 'missing receipt') {
        f.verify.mockResolvedValue(null)
      }
      if (reason === 'terminal failure') {
        f.verify.mockResolvedValue({ reply: '', terminalFailure: true })
      }
      if (reason === 'unsupported') {
        delete f.adapter.verifyDurableTurn
      }
      expect(await f.queue.reconcileManagedRequest('original-agent', 'original-request')).toEqual(
        f.item
      )
      expect(f.queue.list(f.item).blockedReason).toBe('external_unknown')
      expect(f.send).not.toHaveBeenCalled()
    }
  )
  it.each(['scope', 'scope timestamp', 'item'])(
    'refuses stale completed proof after the %s changes',
    async (changed) => {
      const f = fixture('original-turn', true)
      f.verify.mockImplementation(async () => {
        inspectStore(f.databasePath, (store) => {
          if (changed.startsWith('scope')) {
            store.putScopeState(
              f.item,
              changed === 'scope' ? 'working' : 'unknown',
              '2026-10-09T00:00:00Z',
              changed === 'scope' ? 'new-external-turn' : f.item.turnId
            )
          } else {
            store.put({ ...f.item, updatedAt: '2026-10-09T00:00:00Z' })
          }
        })
        return { reply: 'verified old result' }
      })
      await f.queue.reconcileManagedRequest('original-agent', 'original-request')
      expect(f.queue.list(f.item).blockedReason).toBe(
        changed === 'scope' ? 'external_working' : 'external_unknown'
      )
      expect(f.send).not.toHaveBeenCalled()
    }
  )
  it.each([false, true])(
    'drains only new work after external proof; writer refusal=%s',
    async (locked) => {
      const f = fixture('original-turn', true)
      const send = vi.fn<NonNullable<NativeSessionAdapter['send']>>(
        async (_binding, _text, options) => {
          if (locked) {
            const error = new Error('original writer remains active')
            error.name = 'CodexActiveWriterError'
            throw error
          }
          options?.beforeSend()
          return { turnId: 'new-turn' }
        }
      )
      f.adapter.send = send
      const next = f.queue.enqueue({
        hostKey: f.item.hostKey,
        binding: f.item.binding,
        text: 'next request',
        idempotencyKey: 'next-request'
      })
      await vi.waitFor(() => {
        const current = f.queue.list(f.item).items.find((entry) => entry.id === next.id)
        expect(current).toMatchObject(
          locked
            ? { status: 'failed', failureKind: 'not_sent' }
            : { status: 'submitted', turnId: 'new-turn' }
        )
      })
      expect(send).toHaveBeenCalledTimes(1)
      expect(send.mock.calls[0]?.[1]).toBe('next request')
      expect(f.queue.list(f.item).items.find((entry) => entry.id === f.item.id)).toEqual(f.item)
      expect(f.send).not.toHaveBeenCalled()
    }
  )
  it('recovers an exact native terminal failure without completing or resending it', async () => {
    const f = fixture()
    f.verify.mockResolvedValue({
      reply: '',
      terminalFailure: true,
      errorCode: 'hermes_receipt_native_failed'
    })
    expect(
      await f.queue.reconcileManagedRequest('original-agent', 'original-request')
    ).toMatchObject({
      id: f.item.id,
      status: 'failed',
      errorCode: 'hermes_receipt_native_failed',
      turnId: f.item.turnId
    })
    expect(f.send).not.toHaveBeenCalled()
  })
  it('reconciles a restarted original request once, retaining identity and no new send', async () => {
    const f = fixture()
    expect(f.queue.findManagedRequest('original-agent', 'original-request')?.status).toBe('unknown')
    const result = await f.queue.reconcileManagedRequest('original-agent', 'original-request')
    expect(result).toMatchObject({
      id: f.item.id,
      idempotencyKey: f.item.idempotencyKey,
      turnId: f.item.turnId,
      status: 'completed',
      binding: f.item.binding
    })
    await f.queue.reconcileManagedRequest('original-agent', 'original-request')
    expect(f.verify).toHaveBeenCalledTimes(1)
    expect(f.verify).toHaveBeenCalledWith(f.item.binding, f.item.turnId, f.item.text)
    expect(f.send).not.toHaveBeenCalled()
    expect(f.queue.list(f.item).items).toHaveLength(1)
  })
  it.each(['missing id', 'unsupported', 'unconfirmed', 'read failure'])(
    'retains unknown for %s',
    async (kind) => {
      const f = fixture(kind === 'missing id' ? '' : 'original-turn')
      if (kind === 'unsupported') {
        delete f.adapter.verifyDurableTurn
      }
      if (kind === 'unconfirmed') {
        f.verify.mockResolvedValue(null)
      }
      if (kind === 'read failure') {
        f.verify.mockRejectedValue(new Error('unavailable'))
      }
      expect(
        (await f.queue.reconcileManagedRequest('original-agent', 'original-request'))?.status
      ).toBe('unknown')
      expect(f.send).not.toHaveBeenCalled()
    }
  )
  it('rechecks ownership and current state after provider I/O', async () => {
    const f = fixture()
    let finish: ((value: { reply: string }) => void) | undefined
    f.verify.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
    const reading = f.queue.reconcileManagedRequest('original-agent', 'original-request')
    await f.queue.resolveUnknown(f.item, f.item.id, 'not_sent')
    finish?.({ reply: 'stale proof' })
    expect((await reading)?.status).toBe('failed')
    expect(f.send).not.toHaveBeenCalled()
  })
  it('does not modify a closed owner after provider I/O', async () => {
    const f = fixture()
    let finish: ((value: { reply: string }) => void) | undefined
    f.verify.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
    const reading = f.queue.reconcileManagedRequest('original-agent', 'original-request')
    f.queue.close()
    finish?.({ reply: 'late proof' })
    expect(await reading).toBeNull()
  })
})
