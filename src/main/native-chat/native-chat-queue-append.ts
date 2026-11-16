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
    !['submitted', 'working'].includes(item.status) ||
    !item.turnId
  ) {
    return false
  }
  const adapter = owner.adapters.get(item.binding.agent)
  if (!adapter?.appendInput) {
    return false
  }
  return adapter.appendInput(item.binding, text, { expectedTurnId: item.turnId, clientRequestId })
}
