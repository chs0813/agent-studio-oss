import { nativeChatQueuePrompt } from '../../shared/native-chat-message-queue'
import { isDeepStrictEqual } from 'node:util'
import type { NativeChatQueueItem } from '../../shared/native-chat-message-queue'
import type { NativeChatQueueOwner } from './native-chat-message-queue-owner'
import { textFromMessage } from '../workflow/workflow-data-plane-utils'
import { readIdleNativeTurn } from '../native-session/native-session-history-recovery'

/** Certify an exact completed turn without submitting, resuming, or reading another turn's final. */
export async function readNativeQueueFinal(owner: NativeChatQueueOwner, item: NativeChatQueueItem) {
  if (
    item.status !== 'completed' ||
    !item.turnId ||
    !isDeepStrictEqual(owner.store.get(item.id), item)
  ) {
    throw new Error('native_chat_final_unverifiable')
  }
  const adapter = owner.adapters.get(item.binding.agent)
  if (!adapter) {
    throw new Error('native_chat_final_unverifiable')
  }
  let reply: { messageId?: string; reply: string; terminalFailure?: true } | null = null
  if (adapter.verifyDurableTurn && !adapter.exactSessionTurn) {
    reply = await adapter.verifyDurableTurn(
      item.binding,
      item.turnId,
      nativeChatQueuePrompt(item),
      item.finalMessageId
    )
  } else if (adapter.readHistory) {
    const messages = await adapter.readHistory(item.binding, 300)
    const final = messages?.findLast(
      (message) =>
        message.role === 'assistant' &&
        message.turnId === item.turnId &&
        message.phase !== 'commentary' &&
        (!item.finalMessageId || message.id === item.finalMessageId)
    )
    if (final) {
      reply = { messageId: final.id, reply: textFromMessage(final) }
    }
  }
  if (!reply && item.finalMessageId) {
    const history = await readIdleNativeTurn(
      adapter,
      item.binding,
      item.text,
      item.createdAt,
      owner.now().getTime(),
      { turnId: item.turnId }
    )
    if (history.outcome === 'completed' && history.messageId === item.finalMessageId) {
      reply = history
    }
  }
  if (
    owner.isClosed() ||
    !reply?.messageId ||
    reply.terminalFailure ||
    !reply.reply.trim() ||
    (item.finalMessageId && reply.messageId !== item.finalMessageId) ||
    !isDeepStrictEqual(owner.store.get(item.id), item)
  ) {
    throw new Error('native_chat_final_unverifiable')
  }
  if (!item.finalMessageId) {
    owner.store.put({ ...item, finalMessageId: reply.messageId })
    owner.emit(item)
  }
  return { messageId: reply.messageId, reply: reply.reply }
}
