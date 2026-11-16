import { nativeChatQueuePrompt } from '../../shared/native-chat-message-queue'
import type { NativeChatQueueItem } from '../../shared/native-chat-message-queue'
import type { NativeSessionAdapter } from '../../shared/native-session-adapter-types'

/** Original native evidence reader shared by read-only review and original receipt reconciliation. */
export async function readNativeQueueReceipt(
  original: NativeChatQueueItem,
  adapter: NativeSessionAdapter
) {
  let readError: 'original_owner_read_failed' | undefined
  let receipt: {
    reply: string
    messageId?: string
    terminalFailure?: true
    errorCode?: string
  } | null
  try {
    receipt = original.turnId
      ? ((await adapter.verifyDurableTurn?.(
          original.binding,
          original.turnId,
          nativeChatQueuePrompt(original)
        )) ?? null)
      : null
    if (
      !receipt &&
      original.status === 'unknown' &&
      (original.errorCode === 'native_cli_turn_unconfirmed' ||
        original.errorCode === 'native_cli_result_unconfirmed')
    ) {
      receipt =
        (await adapter.verifyDurableCommand?.(original.binding, {
          text: original.text,
          startedAt: original.createdAt,
          completedAt: original.updatedAt
        })) ?? null
    }
  } catch {
    receipt = null
    readError = 'original_owner_read_failed'
  }
  return { receipt, readError }
}
