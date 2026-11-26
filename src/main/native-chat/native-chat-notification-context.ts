import type { NativeChatQueueItem } from '../../shared/native-chat-message-queue'
import {
  isPassiveNativeChatInput,
  isPassiveNativeChatNotice,
  nativeChatQueueScopeKey
} from '../../shared/native-chat-message-queue'
import type { NativeChatMessageQueueStore } from './native-chat-message-queue-store'

/**
 * A queued private-message reply that rides along with the turn about to start in the same
 * session instead of waking the Agent once more. Replies wake their recipient (2026-11-17), so
 * replies that arrived while it was busy or held would otherwise each start a turn of their own;
 * carried together they cost one wake. Requests stay separate: each asks for its own answer.
 */
function isCarriedReply(entry: NativeChatQueueItem, carrier: NativeChatQueueItem): boolean {
  return (
    entry.id !== carrier.id &&
    entry.status === 'queued' &&
    entry.origin?.kind === 'agent_direct' &&
    entry.origin.direction === 'reply' &&
    !entry.attachments?.length &&
    entry.binding.managedAgentId === carrier.binding.managedAgentId
  )
}

/** Freeze passive replies in the next real request so history recovery sees the same prompt. */
export function prepareNativeNotificationContext(
  store: NativeChatMessageQueueStore,
  item: NativeChatQueueItem,
  now: string = new Date().toISOString()
) {
  if (item.notificationContext || isPassiveNativeChatInput(item)) {
    return item
  }
  const scopeKey = nativeChatQueueScopeKey(item)
  for (const entry of store.list(scopeKey)) {
    if (isCarriedReply(entry, item)) {
      // Completed without a turn of its own: the shape an unread passive reply already has.
      store.put({ ...entry, status: 'completed', updatedAt: now })
    }
  }
  const items = store.list(scopeKey)
  const consumed = new Set(items.flatMap((entry) => entry.notificationContext?.itemIds ?? []))
  const unread = items.filter(
    (entry) =>
      isPassiveNativeChatNotice(entry) &&
      entry.binding.managedAgentId === item.binding.managedAgentId &&
      !consumed.has(entry.id)
  )
  const parent = item.retryOfItemId ? store.get(item.retryOfItemId) : null
  const retained = parent?.failureKind === 'not_sent' ? parent.notificationContext : undefined
  if (!unread.length && !retained) {
    return item
  }
  const context = {
    itemIds: [...(retained?.itemIds ?? []), ...unread.map((entry) => entry.id)],
    text: [retained?.text, ...unread.map((entry) => entry.text)].filter(Boolean).join('\n\n')
  }
  const next = { ...item, notificationContext: context }
  store.put(next)
  return next
}
