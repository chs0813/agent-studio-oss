import { describe, expect, it } from 'vitest'
import {
  nativeChatQueueScopeKey,
  type NativeChatQueueScope
} from '../../shared/native-chat-message-queue'
import { NativeChatMessageQueueStore } from './native-chat-message-queue-store'
import { findNativeChatFolderHolder, UNVERIFIED_FOLDER_HOLD_MS } from './native-chat-folder-lock'
import { releaseAttestedNativeQueueScope } from './native-chat-queue-durable-recovery'
import { recordFolderWrite } from './native-chat-folder-writes.test-support'

const holder: NativeChatQueueScope = {
  hostKey: 'local',
  binding: { agent: 'claude', sessionId: 'old-session', cwd: '/workspace' }
}
const waiter: NativeChatQueueScope = {
  hostKey: 'local',
  binding: { agent: 'claude', sessionId: 'new-session', cwd: '/workspace/app' }
}

describe('unconfirmed folder holders', () => {
  it('stop blocking other chats after the bounded hold', () => {
    const store = new NativeChatMessageQueueStore(':memory:')
    const since = Date.parse('2026-10-30T12:00:00.000Z')
    store.putScopeState(holder, 'unknown', new Date(since).toISOString())
    recordFolderWrite(holder.binding, '/workspace/app')
    expect(findNativeChatFolderHolder(store, waiter, since + 60_000)).toMatchObject({
      state: 'unknown'
    })
    expect(findNativeChatFolderHolder(store, waiter, since + UNVERIFIED_FOLDER_HOLD_MS)).toBeNull()
    store.putScopeState(holder, 'working', new Date(since).toISOString())
    expect(findNativeChatFolderHolder(store, waiter, since + 3 * 86_400_000)).toMatchObject({
      state: 'working'
    })
    store.close()
  })

  it('keeps the same managed Agent fenced across folders until its owner settles', () => {
    const store = new NativeChatMessageQueueStore(':memory:')
    const source = { ...holder, binding: { ...holder.binding, managedAgentId: 'same-agent' } }
    const target = {
      hostKey: 'local' as const,
      origin: {
        kind: 'agent_direct',
        fromAgentId: 'sender',
        fromName: 'Sender',
        dmId: 'reply',
        direction: 'reply'
      } as const,
      binding: {
        agent: 'claude' as const,
        managedAgentId: 'same-agent',
        sessionId: 'reply-session'
      }
    }
    const since = Date.parse('2026-10-30T12:00:00.000Z')
    try {
      store.putScopeState(source, 'unknown', new Date(since).toISOString(), 'original-turn')
      expect(findNativeChatFolderHolder(store, target, since + 3 * 86_400_000)).toMatchObject({
        managedAgentId: 'same-agent',
        state: 'unknown'
      })
      store.putScopeState(source, 'idle', new Date(since + 3 * 86_400_000).toISOString())
      expect(findNativeChatFolderHolder(store, target, since + 3 * 86_400_000)).toBeNull()
    } finally {
      store.close()
    }
  })

  it('are released when the user settles the last unconfirmed message', () => {
    const store = new NativeChatMessageQueueStore(':memory:')
    const at = '2026-10-30T12:00:33.153Z'
    store.putScopeState(holder, 'unknown', at)
    const item = {
      ...holder,
      id: 'item-1',
      idempotencyKey: 'key-1',
      text: '/compact',
      status: 'interrupted' as const,
      createdAt: at,
      updatedAt: '2026-10-30T12:00:33.151Z'
    }
    store.put(item)
    releaseAttestedNativeQueueScope(store, item, '2026-11-03T06:04:26.952Z')
    expect(store.getScopeState(nativeChatQueueScopeKey(holder))?.state).toBe('idle')
    store.close()
  })
})
