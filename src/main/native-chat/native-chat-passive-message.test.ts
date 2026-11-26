import { afterEach, describe, expect, it, vi } from 'vitest'
import { NativeChatMessageQueue } from './native-chat-message-queue'
import {
  NativeChatMessageQueueStore,
  nativeChatQueueScopeKey
} from './native-chat-message-queue-store'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { prepareNativeNotificationContext } from './native-chat-notification-context'
import type {
  NativeSessionAdapter,
  NativeSessionBinding
} from '../../shared/native-session-adapter-types'
import { NATIVE_SESSION_CAPABILITY_PROFILES } from '../../shared/agent-studio/native-session-capability-types'

const closes: (() => void)[] = []
afterEach(() => closes.splice(0).forEach((close) => close()))
function fixture() {
  const send = vi.fn(async () => ({ turnId: 'turn' }))
  const adapter: NativeSessionAdapter = {
    capabilities: NATIVE_SESSION_CAPABILITY_PROFILES.codexAppServer,
    resume: async () => ({ runtimeSessionId: 'session', messages: [] }),
    send,
    sendWithReceipt: send,
    abort: vi.fn(async () => {}),
    close: async () => {},
    onEvent: () => () => {}
  }
  const queue = new NativeChatMessageQueue({
    databasePath: ':memory:',
    adapters: new Map([['codex', adapter]])
  })
  closes.push(() => queue.close())
  const binding: NativeSessionBinding = {
    agent: 'codex',
    sessionId: 'session',
    managedAgentId: 'recipient',
    cwd: '/workspace'
  }
  const origin = {
    kind: 'agent_direct' as const,
    fromAgentId: 'sender',
    fromName: '同事',
    dmId: 'dm',
    direction: 'reply' as const
  }
  return { queue, binding, origin, send, adapter }
}
describe('private notices are passive; replies wake the sender', () => {
  it('does not copy another recipient’s notice when provider session keys overlap', async () => {
    const f = fixture()
    f.queue.enqueueManagedRequest({
      hostKey: 'local',
      binding: { ...f.binding, managedAgentId: 'other' },
      text: '另一人的私信',
      idempotencyKey: 'foreign-notice',
      origin: { ...f.origin, direction: 'notice' }
    })
    f.queue.enqueueManagedRequest({
      hostKey: 'local',
      binding: f.binding,
      text: '自己的工作',
      idempotencyKey: 'own-turn'
    })
    await vi.waitFor(() => expect(f.send).toHaveBeenCalledOnce())
    expect(f.send.mock.calls[0]).not.toEqual(
      expect.arrayContaining([expect.stringContaining('另一人的私信')])
    )
  })
  it('consumes a passive notice once across consecutive requests and readbacks', () => {
    const f = fixture()
    const store = new NativeChatMessageQueueStore(':memory:')
    const key = nativeChatQueueScopeKey({ hostKey: 'local', binding: f.binding })
    const base = {
      hostKey: 'local' as const,
      binding: f.binding,
      text: '工作',
      status: 'queued' as const,
      createdAt: '2026-11-07T00:00:00Z',
      updatedAt: '2026-11-07T00:00:00Z'
    }
    store.insert(key, {
      ...base,
      id: 'notice',
      idempotencyKey: 'notice',
      origin: f.origin,
      text: '结果',
      status: 'completed'
    })
    const first = { ...base, id: 'first', idempotencyKey: 'first' }
    const second = { ...base, id: 'second', idempotencyKey: 'second' }
    store.insert(key, first)
    store.insert(key, second)
    try {
      const saved = prepareNativeNotificationContext(store, first)
      expect(saved.notificationContext?.itemIds).toEqual(['notice'])
      expect(prepareNativeNotificationContext(store, saved)).toEqual(saved)
      expect(prepareNativeNotificationContext(store, second).notificationContext).toBeUndefined()
    } finally {
      store.close()
    }
  })
  it('carries replies that queued together into one turn; requests keep their own turn', () => {
    const f = fixture()
    const store = new NativeChatMessageQueueStore(':memory:')
    const key = nativeChatQueueScopeKey({ hostKey: 'local', binding: f.binding })
    const base = {
      hostKey: 'local' as const,
      binding: f.binding,
      status: 'queued' as const,
      createdAt: '2026-11-18T00:00:00Z',
      updatedAt: '2026-11-18T00:00:00Z'
    }
    const reply = (id: string, text: string) => ({
      ...base,
      id,
      idempotencyKey: id,
      text,
      origin: { ...f.origin, dmId: id }
    })
    store.insert(key, reply('a', 'A 的回复'))
    store.insert(key, reply('b', 'B 的回复'))
    store.insert(key, {
      ...reply('req', '新任务'),
      origin: { ...f.origin, dmId: 'req', direction: 'request' as const }
    })
    try {
      const carrier = store.get('a')
      if (!carrier) {
        throw new Error('missing carrier')
      }
      const sent = prepareNativeNotificationContext(store, carrier, '2026-11-18T00:01:00Z')
      expect(sent.notificationContext).toEqual({ itemIds: ['b'], text: 'B 的回复' })
      expect(store.get('b')?.status).toBe('completed')
      expect(store.get('req')?.status).toBe('queued')
    } finally {
      store.close()
    }
  })
  it('turns a queued notice into a passive notice on recovery', () => {
    const f = fixture()
    const root = mkdtempSync(join(tmpdir(), 'studio-passive-recovery-'))
    const databasePath = join(root, 'queue.sqlite')
    const store = new NativeChatMessageQueueStore(databasePath)
    store.insert(nativeChatQueueScopeKey({ hostKey: 'local', binding: f.binding }), {
      hostKey: 'local',
      binding: f.binding,
      id: 'old-reply',
      idempotencyKey: 'old-reply',
      text: '过期排队的通知',
      origin: { ...f.origin, direction: 'notice' as const },
      status: 'queued',
      createdAt: '2026-11-07T00:00:00Z',
      updatedAt: '2026-11-07T00:00:00Z'
    })
    store.close()
    const recovered = new NativeChatMessageQueue({
      databasePath,
      adapters: new Map([['codex', f.adapter]])
    })
    closes.push(() => {
      recovered.close()
      rmSync(root, { recursive: true, force: true })
    })
    expect(recovered.list({ hostKey: 'local', binding: f.binding }).items[0]?.status).toBe(
      'completed'
    )
    expect(f.send).not.toHaveBeenCalled()
  })
  it('a notice is visible as a notification and does not start or abort a turn', async () => {
    const f = fixture()
    const item = f.queue.enqueueManagedRequest({
      hostKey: 'local',
      binding: f.binding,
      text: '私信失败通知',
      idempotencyKey: 'notice',
      origin: { ...f.origin, direction: 'notice' }
    })
    expect(item.status).toBe('completed')
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(f.send).not.toHaveBeenCalled()
    expect(f.adapter.abort).not.toHaveBeenCalled()
  })
  it('a reply wakes the sender without waiting for the person to write', async () => {
    const f = fixture()
    const item = f.queue.enqueueManagedRequest({
      hostKey: 'local',
      binding: f.binding,
      text: '原任务的回信',
      idempotencyKey: 'reply',
      origin: f.origin
    })
    expect(item.status).toBe('queued')
    await vi.waitFor(() => expect(f.send).toHaveBeenCalledOnce())
    expect(f.send.mock.calls[0]).toEqual(
      expect.arrayContaining([expect.stringContaining('原任务的回信')])
    )
  })
  it('carries unread notifications into the next requested turn once, preserving their original record', async () => {
    const f = fixture()
    f.queue.enqueueManagedRequest({
      hostKey: 'local',
      binding: f.binding,
      text: '同事的完整结果',
      idempotencyKey: 'notice',
      origin: { ...f.origin, direction: 'notice' }
    })
    f.queue.enqueueManagedRequest({
      hostKey: 'local',
      binding: f.binding,
      text: '继续现有任务',
      idempotencyKey: 'next'
    })
    await vi.waitFor(() => expect(f.send).toHaveBeenCalledTimes(1))
    expect(f.send.mock.calls[0]).toEqual(
      expect.arrayContaining([expect.stringContaining('同事的完整结果')])
    )
  })
})
