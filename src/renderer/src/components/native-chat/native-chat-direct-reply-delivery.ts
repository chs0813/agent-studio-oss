import type { NativeChatMessage } from '../../../../shared/native-chat-types'
import type { NativeChatQueueItem } from '../../../../shared/native-chat-message-queue'
import type { NativeChatMessageDelivery } from './native-chat-message-delivery'

/** Mark only the original turn's final assistant answer, never its progress or another turn. */
export function appendDirectReplyDelivery(
  delivery: Map<string, NativeChatMessageDelivery>,
  items: readonly NativeChatQueueItem[],
  transcript: readonly NativeChatMessage[]
): void {
  for (const item of items) {
    if (item.origin?.direction !== 'request' || !item.directReply || !item.turnId) {
      continue
    }
    const final = item.finalMessageId
      ? transcript.find(
          (message) =>
            message.role === 'assistant' &&
            message.id === item.finalMessageId &&
            (!message.turnId || message.turnId === item.turnId)
        )
      : item.status === 'completed'
        ? transcript.findLast(
            (message) =>
              message.role === 'assistant' &&
              message.turnId === item.turnId &&
              message.blocks.some((block) => block.type === 'text' && block.text.trim())
          )
        : undefined
    if (final) {
      delivery.set(final.id, {
        state: 'sent',
        actions: [],
        origin: item.origin,
        directReply: item.directReply
      })
    }
  }
}
