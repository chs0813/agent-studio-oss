import type { NativeChatQueueItem } from '../../shared/native-chat-message-queue'
import {
  nativeChatQueueScopeKey,
  type NativeChatMessageQueueStore
} from './native-chat-message-queue-store'

/**
 * A send the person stopped (Stop or Steer) that then rejects ended because of that stop: it is
 * interrupted, not a failed or uncertain delivery. Its settled send also proves the provider turn
 * returned, so the chat is released for the steered message instead of waiting on a review.
 */
export function settleOperatorStoppedSend(
  deps: {
    store: NativeChatMessageQueueStore
    now: () => Date
    onChange: (item: NativeChatQueueItem) => void
  },
  latest: NativeChatQueueItem,
  requestDrain: (scopeKey: string) => void
): boolean {
  if (latest.cancellationSource !== 'operator') {
    return false
  }
  const now = deps.now().toISOString()
  deps.store.put({
    ...latest,
    status: 'interrupted',
    errorCode: undefined,
    failureKind: undefined,
    updatedAt: now
  })
  const scopeKey = nativeChatQueueScopeKey(latest)
  const external = deps.store.getScopeState(scopeKey)
  if (external?.state === 'unknown') {
    deps.store.putScopeState(latest, 'idle', now, external.turnId)
  }
  deps.onChange(latest)
  requestDrain(scopeKey)
  return true
}
