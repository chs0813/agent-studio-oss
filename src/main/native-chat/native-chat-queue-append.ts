import type { NativeChatQueueScope } from '../../shared/native-chat-message-queue'
import { nativeChatQueueScopeKey } from '../../shared/native-chat-message-queue'
import type { NativeChatQueueOwner } from './native-chat-message-queue-owner'

/** Unlike steerQueued, this never interrupts or resubmits the active request. */
export async function appendNativeQueueInput(
  owner: NativeChatQueueOwner,
  scope: NativeChatQueueScope,
  itemId: string,
  text: string,
  clientRequestId: string
) {
  const item = owner.store.get(itemId)
  if (
    owner.isClosed() ||
    !item ||
    nativeChatQueueScopeKey(item) !== nativeChatQueueScopeKey(scope) ||
    item.binding.managedAgentId !== scope.binding.managedAgentId ||
    !['submitted', 'working'].includes(item.status)
  ) {
    return false
  }
  const adapter = owner.adapters.get(item.binding.agent)
  if (!adapter?.appendInput) {
    return false
  }
  // Why the attempt: Claude and Hermes learn their turn id only when the turn ends, so their
  // running turn is identified by the queue attempt that started it.
  return adapter.appendInput(item.binding, text, {
    ...(item.turnId ? { expectedTurnId: item.turnId } : {}),
    expectedAttemptId: item.id,
    clientRequestId
  })
}
