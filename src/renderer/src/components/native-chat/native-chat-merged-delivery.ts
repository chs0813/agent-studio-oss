import type { NativeChatQueueItem } from '../../../../shared/native-chat-message-queue'
import type { NativeChatMessageDelivery } from './native-chat-message-delivery'

/**
 * A supplement written into the reply in progress reads as sent, like any message the system
 * took, with no "merged" label; native apps show nothing more either. Cancelling could no
 * longer undo it, so it offers no actions.
 */
export function mergedQueueDelivery(
  item: NativeChatQueueItem,
  itemId: string
): NativeChatMessageDelivery | null {
  return item.merge ? { state: item.merge.pending ? 'sending' : 'sent', actions: [], itemId } : null
}
