import type { NativeChatQueueItem } from '../../shared/native-chat-message-queue'
import { nativeChatQueueScopeKey } from '../../shared/native-chat-message-queue'
import type { NativeChatMessageQueueStore } from './native-chat-message-queue-store'

/** Freeze passive replies in the next real request so history recovery sees the same prompt. */
export function prepareNativeNotificationContext(
  store: NativeChatMessageQueueStore,
  item: NativeChatQueueItem
) {
  if (
    item.notificationContext ||
    item.notificationOnly ||
    (item.origin?.kind === 'agent_direct' && item.origin.direction !== 'request')
  ) {
    return item
  }
  const items = store.list(nativeChatQueueScopeKey(item))
  const consumed = new Set(items.flatMap((entry) => entry.notificationContext?.itemIds ?? []))
  const unread = items.filter(
    (entry) =>
      entry.status === 'completed' &&
      entry.binding.managedAgentId === item.binding.managedAgentId &&
      (entry.notificationOnly ||
        (entry.origin?.kind === 'agent_direct' && entry.origin.direction !== 'request')) &&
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
