import { NATIVE_SESSION_CAPABILITY_PROFILES } from '../../shared/agent-studio/native-session-capability-types'
import { afterEach, expect, it, vi } from 'vitest'
import { NativeChatMessageQueueStore } from './native-chat-message-queue-store'
import { recoverNativeQueueItem } from './native-chat-queue-durable-recovery'
import { abortNativeQueueScope } from './native-chat-message-queue-interruption'
import {
  nativeChatQueueScopeKey,
  type NativeChatQueueItem
} from '../../shared/native-chat-message-queue'
import type { NativeSessionAdapter } from '../../shared/native-session-adapter-types'
import { readNativeQueueFinal } from './native-chat-queue-final'

const stores: NativeChatMessageQueueStore[] = []
afterEach(() => stores.splice(0).forEach((store) => store.close()))
function fixture() {
  const item: NativeChatQueueItem = {
    id: 'original',
    idempotencyKey: 'original',
    hostKey: 'local',
    binding: { agent: 'grok', sessionId: 'original', managedAgentId: 'grok-agent' },
    status: 'unknown',
    text: 'Do the task',
    turnId: 'uncertain-turn',
    createdAt: '2026-11-07T07:00:00Z',
    updatedAt: '2026-11-07T07:00:01Z'
  }
  const store = new NativeChatMessageQueueStore(':memory:')
  stores.push(store)
  store.insert(nativeChatQueueScopeKey(item), item)
  store.putScopeState(item, 'unknown', item.updatedAt, item.turnId)
  const adapter: NativeSessionAdapter = {
    capabilities: NATIVE_SESSION_CAPABILITY_PROFILES.grokAcp,
    send: vi.fn(),
    resume: vi.fn(),
    close: vi.fn(),
    onEvent: () => () => {},
    inspectExecutionState: vi.fn().mockResolvedValue('exited'),
    abort: vi.fn().mockResolvedValue(undefined),
    readHistory: vi.fn().mockResolvedValue([])
  }
  const input = {
    item,
    store,
    adapter,
    now: () => new Date('2026-11-07T07:00:02Z'),
    isClosed: () => false,
    onRecovered: vi.fn()
  }
  return { ...input, input }
}
it('requeues the same private request once and persists that decision across recovery', async () => {
  const f = fixture()
  await recoverNativeQueueItem(f.input)
  expect(f.store.get(f.item.id)).toMatchObject({
    status: 'queued',
    historyRetried: true,
    idempotencyKey: 'original'
  })
  f.store.put({ ...f.store.get(f.item.id)!, status: 'unknown' })
  await recoverNativeQueueItem({ ...f.input, item: f.store.get(f.item.id) })
  expect(f.store.get(f.item.id)).toMatchObject({ status: 'failed', errorCode: 'unverifiable' })
})
it('recovers a private reply and lets its original consumer read that exact history reply', async () => {
  const f = fixture()
  vi.mocked(f.adapter.readHistory!).mockResolvedValue([
    {
      id: 'u',
      role: 'user',
      blocks: [{ type: 'text', text: 'Do the task' }],
      timestamp: Date.parse(f.item.createdAt),
      source: 'hook'
    },
    {
      id: 'a',
      role: 'assistant',
      blocks: [{ type: 'text', text: 'Done' }],
      timestamp: Date.parse(f.item.createdAt),
      source: 'hook'
    }
  ])
  await recoverNativeQueueItem(f.input)
  const completed = f.store.get(f.item.id)!
  expect(completed).toMatchObject({ status: 'completed', finalMessageId: 'a' })
  expect(
    await readNativeQueueFinal(
      {
        ...f.input,
        adapters: new Map([['grok', f.adapter]]),
        emit: vi.fn(),
        requestDrain: vi.fn()
      },
      completed
    )
  ).toEqual({ messageId: 'a', reply: 'Done' })
})
it('keeps cancellation busy until the original owner reports idle, then drains waiting work', async () => {
  const f = fixture()
  vi.mocked(f.adapter.inspectExecutionState!).mockResolvedValue('live')
  const deps = {
    store: f.store,
    adapters: new Map([['grok', f.adapter]]),
    emit: vi.fn(),
    requestDrain: vi.fn()
  }
  await abortNativeQueueScope(deps, f.item)
  expect(f.adapter.abort).toHaveBeenCalledOnce()
  expect(f.store.get(f.item.id)).toMatchObject({
    status: 'unknown',
    errorCode: 'native_chat_cancel_pending'
  })
  expect(f.store.getScopeState(nativeChatQueueScopeKey(f.item))?.state).toBe('unknown')
  vi.mocked(f.adapter.inspectExecutionState!).mockResolvedValue('exited')
  await recoverNativeQueueItem({ ...f.input, item: f.store.get(f.item.id) })
  expect(f.store.get(f.item.id)?.status).toBe('interrupted')
  expect(f.store.getScopeState(nativeChatQueueScopeKey(f.item))?.state).toBe('idle')
})

it('preserves the unknown deadline through restart and releases only the fence after a later idle proof', async () => {
  const f = fixture()
  vi.mocked(f.adapter.inspectExecutionState!).mockResolvedValue('unverifiable')
  f.store.put(f.item)
  f.store.recoverInterruptedRuntime('2026-11-07T07:30:00Z')
  expect(f.store.get(f.item.id)?.unknownSince).toBe(f.item.updatedAt)
  await recoverNativeQueueItem({
    ...f.input,
    item: f.store.get(f.item.id),
    now: () => new Date('2026-11-07T08:00:02Z')
  })
  const failed = f.store.get(f.item.id)!
  expect(failed).toMatchObject({ status: 'failed', errorCode: 'unverifiable' })
  expect(f.store.getScopeState(nativeChatQueueScopeKey(f.item))?.state).toBe('unknown')
  vi.mocked(f.adapter.inspectExecutionState!).mockResolvedValue('exited')
  await recoverNativeQueueItem({ ...f.input, item: failed })
  expect(f.store.get(f.item.id)).toEqual(failed)
  expect(f.store.getScopeState(nativeChatQueueScopeKey(f.item))?.state).toBe('idle')
})
