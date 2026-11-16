import { NativeChatMessageQueue } from './native-chat-message-queue'
import { NATIVE_SESSION_CAPABILITY_PROFILES } from '../../shared/agent-studio/native-session-capability-types'
import type { NativeSessionEvent } from '../../shared/native-session-adapter-types'
import { afterEach, expect, it, vi } from 'vitest'
import {
  directMessagesFixture,
  dmBinding
} from '../studio-messaging/studio-direct-messages.fixture'
import { NativeChatDirectReplies } from './native-chat-direct-replies'

const cleanups: (() => void)[] = []
afterEach(() => {
  for (const close of cleanups.splice(0)) {
    close()
  }
})
async function fixture() {
  const f = directMessagesFixture()
  cleanups.push(f.close)
  const sent = await f.service.send(f.caller, 'to', 'question')
  f.change(`studio-dm:${sent.dmId}:request`, {
    status: 'completed',
    turnId: 'request-turn',
    finalMessageId: 'answer'
  })
  await vi.waitFor(() => expect(f.host.send).toHaveBeenCalledTimes(2))
  const notify = vi.fn()
  const projection = new NativeChatDirectReplies(notify)
  const disconnect = projection.connect(f.repository.directMessages)
  cleanups.push(() => {
    disconnect()
    projection.close()
  })
  const item = f.items.get(`studio-dm:${sent.dmId}:request`)!
  const snapshot = { hostKey: 'local' as const, binding: dmBinding('to'), items: [item] }
  return { ...f, sent, notify, projection, snapshot }
}
it.each(['replied', 'delivered', 'failed', 'unknown'] as const)(
  'reads reply %s from its original record without storing another copy',
  async (status) => {
    const f = await fixture()
    const row = f.repository.directMessages.get(f.sent.dmId)!
    f.repository.directMessages.put({
      ...row,
      status,
      errorCode: status === 'failed' ? 'provider_error' : null
    })
    const item = f.projection.project(f.snapshot).items[0]!
    expect(item.directReply).toEqual({
      targetName: 'from',
      state: status === 'replied' ? 'sent' : status === 'delivered' ? 'waiting' : status,
      ...(status === 'failed' ? { errorCode: 'provider_error' } : {})
    })
    expect(f.notify).toHaveBeenCalledWith({ hostKey: 'local', binding: dmBinding('to') })
    expect(f.snapshot.items[0]).not.toHaveProperty('directReply')
  }
)
it('does not expose another session, mismatched request, or intentionally omitted reply', async () => {
  const f = await fixture()
  expect(
    f.projection.project({ ...f.snapshot, binding: dmBinding('other') }).items[0]?.directReply
  ).toBeUndefined()
  expect(
    f.projection.project({
      ...f.snapshot,
      items: [{ ...f.snapshot.items[0]!, id: 'another-request' }]
    }).items[0]?.directReply
  ).toBeUndefined()
  f.repository.directMessages.put({
    ...f.repository.directMessages.get(f.sent.dmId)!,
    status: 'no_reply'
  })
  expect(f.projection.project(f.snapshot).items[0]?.directReply).toBeUndefined()
  f.projection.close()
  const notifications = f.notify.mock.calls.length
  f.repository.directMessages.put({
    ...f.repository.directMessages.get(f.sent.dmId)!,
    status: 'replied'
  })
  expect(f.notify).toHaveBeenCalledTimes(notifications)
})

it.each(['claude', 'codex', 'grok', 'hermes', 'openclaw', 'opencode'] as const)(
  'projects the same original reply contract for %s',
  async (agent) => {
    const f = await fixture()
    const binding = { ...f.snapshot.binding, agent }
    f.repository.directMessages.put({
      ...f.repository.directMessages.get(f.sent.dmId)!,
      toBinding: binding,
      status: 'replied'
    })
    const snapshot = {
      ...f.snapshot,
      binding,
      items: f.snapshot.items.map((item) => ({ ...item, binding }))
    }
    expect(f.projection.project(snapshot).items[0]?.directReply?.state).toBe('sent')
  }
)
it('keeps reply metadata scoped to the named recipient even if a session ID is reused', async () => {
  const f = await fixture()
  expect(
    f.projection.project({
      ...f.snapshot,
      binding: { ...f.snapshot.binding, managedAgentId: 'other-recipient' }
    }).items[0]?.directReply
  ).toBeUndefined()
})
it('wires original record changes through queue reads and subscriptions without persisting metadata', async () => {
  const f = await fixture()
  const scope = { hostKey: 'local' as const, binding: dmBinding('to') }
  const listeners = new Set<(event: NativeSessionEvent) => void>()
  const send = async () => {
    for (const listener of listeners) {
      listener({
        binding: scope.binding,
        message: {
          id: 'queue-final',
          role: 'assistant',
          source: 'hook',
          timestamp: 1,
          turnId: 'queue-turn',
          blocks: [{ type: 'text', text: 'answer' }]
        },
        lifecycle: { state: 'completed', turnId: 'queue-turn', timestamp: 1 }
      })
    }
    return { turnId: 'queue-turn' }
  }
  const queue = new NativeChatMessageQueue({
    databasePath: ':memory:',
    adapters: new Map([
      [
        'codex',
        {
          capabilities: NATIVE_SESSION_CAPABILITY_PROFILES.nativeCli,
          resume: async () => ({ runtimeSessionId: 'private', messages: [] }),
          send,
          sendWithReceipt: send,
          abort: async () => {},
          close: async () => {},
          onEvent: (listener: (event: NativeSessionEvent) => void) => {
            listeners.add(listener)
            return () => {
              listeners.delete(listener)
            }
          }
        }
      ]
    ]),
    validateAttachments: async () => []
  })
  const disconnect = queue.connectDirectMessages(f.repository.directMessages)
  try {
    const item = queue.enqueue({
      ...scope,
      text: 'question',
      idempotencyKey: 'queue-request',
      origin: f.snapshot.items[0]!.origin
    })
    await vi.waitFor(() => expect(queue.list(scope).items[0]?.status).toBe('completed'))
    const row = { ...f.repository.directMessages.get(f.sent.dmId)!, requestItemId: item.id }
    f.repository.directMessages.put(row)
    expect(queue.list(scope).items[0]?.directReply?.state).toBe('waiting')
    const notify = vi.fn()
    const stop = queue.subscribe(scope, notify)
    f.repository.directMessages.put({ ...row, status: 'replied' })
    expect(notify.mock.calls.at(-1)?.[0].items[0]?.directReply?.state).toBe('sent')
    disconnect()
    expect(queue.list(scope).items[0]).not.toHaveProperty('directReply')
    stop()
  } finally {
    disconnect()
    queue.close()
  }
})

it('does not feed unchanged bindings back into private-message reconciliation', async () => {
  const f = await fixture()
  f.projection.close()
  let publications = 0
  const feedback = new NativeChatDirectReplies(() => {
    publications++
    // Bound the old feedback cycle so a red regression cannot starve the test runner.
    if (publications > 4) {
      feedback.close()
      return
    }
    f.emit()
  })
  const disconnect = feedback.connect(f.repository.directMessages)
  try {
    f.emit()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(publications).toBe(0)
    expect(f.host.send).toHaveBeenCalledTimes(2)
  } finally {
    disconnect()
  }
})
