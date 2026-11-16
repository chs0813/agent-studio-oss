import { afterEach, expect, it, vi } from 'vitest'
import { NATIVE_SESSION_CAPABILITY_PROFILES } from '../../shared/agent-studio/native-session-capability-types'
import type { NativeSessionAdapter } from '../../shared/native-session-adapter-types'
import type { NativeChatQueueItem } from '../../shared/native-chat-message-queue'
import {
  NativeChatMessageQueueStore,
  nativeChatQueueScopeKey
} from './native-chat-message-queue-store'
import { readNativeQueueFinal } from './native-chat-queue-final'

const stores: NativeChatMessageQueueStore[] = []
afterEach(() => {
  for (const store of stores.splice(0)) {
    store.close()
  }
})
function fixture() {
  const store = new NativeChatMessageQueueStore(':memory:')
  stores.push(store)
  const item: NativeChatQueueItem = {
    id: 'item',
    idempotencyKey: 'key',
    hostKey: 'local',
    binding: { agent: 'codex', sessionId: 'thread' },
    status: 'completed',
    turnId: 'turn',
    text: 'question',
    createdAt: '2026-10-31T00:00:00Z',
    updatedAt: '2026-10-31T00:00:00Z'
  }
  store.insert(nativeChatQueueScopeKey(item), item)
  const verify = vi.fn(async () => ({ reply: 'answer', messageId: 'final' }))
  const send = vi.fn()
  const adapter: NativeSessionAdapter = {
    capabilities: NATIVE_SESSION_CAPABILITY_PROFILES.grokAcp,
    resume: vi.fn(),
    send,
    abort: vi.fn(),
    close: vi.fn(),
    onEvent: () => () => {},
    verifyDurableTurn: verify
  }
  const owner = {
    store,
    adapters: new Map([['codex', adapter]]),
    now: () => new Date(),
    isClosed: () => false,
    emit: vi.fn(),
    requestDrain: vi.fn()
  }
  return { owner, item, verify, send }
}

it('does not attach a final to an item changed while its original transcript is being read', async () => {
  const f = fixture()
  f.verify.mockImplementationOnce(async () => {
    f.owner.store.put({ ...f.item, status: 'unknown' })
    return { reply: 'answer', messageId: 'final' }
  })
  await expect(readNativeQueueFinal(f.owner, f.item)).rejects.toThrow('unverifiable')
  expect(f.owner.store.get(f.item.id)?.finalMessageId).toBeUndefined()
  expect(f.owner.emit).not.toHaveBeenCalled()
  expect(f.send).not.toHaveBeenCalled()
})

it('does not write or send after the owner closes during proof collection', async () => {
  const f = fixture()
  f.verify.mockImplementationOnce(async () => {
    f.owner.isClosed = () => true
    return { reply: 'answer', messageId: 'final' }
  })
  await expect(readNativeQueueFinal(f.owner, f.item)).rejects.toThrow('unverifiable')
  expect(f.owner.store.get(f.item.id)?.finalMessageId).toBeUndefined()
  expect(f.send).not.toHaveBeenCalled()
})
