import { expect, it } from 'vitest'
import { NativeChatMessageQueueStore } from './native-chat-message-queue-store'
import { nativeChatQueueScopeKey } from '../../shared/native-chat-message-queue'
import { nativeQuotaIdentity } from '../native-session/native-quota-identity'
import { pruneStaleNativeQuotaHolds } from './native-chat-quota-preview'

const scope = (sessionId: string) => ({
  hostKey: 'local' as const,
  binding: { agent: 'claude' as const, sessionId }
})

it('drops orphaned holds once their limit has lifted and keeps the ones still in force', () => {
  const store = new NativeChatMessageQueueStore(':memory:')
  const observedAt = '2026-11-03T10:00:00.000Z'
  const lifted = nativeQuotaIdentity('claude', 'lifted')!
  const resetLater = nativeQuotaIdentity('claude', 'later')!
  const undatedOld = nativeQuotaIdentity('claude', 'undated-old')!
  const undatedNew = nativeQuotaIdentity('claude', 'undated-new')!
  try {
    for (const name of ['a', 'b', 'c', 'd']) {
      store.putScopeState(scope(name), 'idle', observedAt)
    }
    store.putQuotaHold(nativeChatQueueScopeKey(scope('a')), {
      identity: lifted,
      observedAt,
      resetAt: '2026-11-06T14:40:00.000Z'
    })
    store.putQuotaHold(nativeChatQueueScopeKey(scope('b')), {
      identity: resetLater,
      observedAt,
      resetAt: '2026-11-07T10:00:00.000Z'
    })
    store.putQuotaHold(nativeChatQueueScopeKey(scope('c')), {
      identity: undatedOld,
      observedAt: '2026-10-25T10:00:00.000Z'
    })
    store.putQuotaHold(nativeChatQueueScopeKey(scope('d')), {
      identity: undatedNew,
      observedAt: '2026-11-06T10:00:00.000Z'
    })
    pruneStaleNativeQuotaHolds(store, new Date('2026-11-07T00:56:00.000Z'))
    expect(store.listQuotaHolds().map((hold) => hold.identity)).toEqual([resetLater, undatedNew])
  } finally {
    store.close()
  }
})
