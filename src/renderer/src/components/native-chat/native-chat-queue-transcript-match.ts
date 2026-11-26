// Whether a queue item's prompt is already in a transcript, and which sent items the loaded
// window cannot place. Shared by the delivery projection and the older-history lookup.

import type { NativeChatMessage } from '../../../../shared/native-chat-types'
import type {
  NativeChatQueueItem,
  NativeChatQueueSnapshot
} from '../../../../shared/native-chat-message-queue'
import { stripStudioPromptDecorations } from '../../../../shared/studio-prompt-decorations'

/** How far before the queue's own clock a transcript row may be stamped and still be it. */
const TRANSCRIPT_CLOCK_SLACK_MS = 5_000

function userText(message: NativeChatMessage): string {
  return stripStudioPromptDecorations(
    message.blocks
      .map((block) => (block.type === 'text' && !block.presentation ? block.text : ''))
      .join('')
  ).trim()
}

/** A sent message stops needing its own bubble once the transcript carries it. */
export function isQueueUserMessage(item: NativeChatQueueItem, message: NativeChatMessage): boolean {
  if (message.role !== 'user') {
    return false
  }
  if (item.turnId && message.turnId) {
    return item.turnId === message.turnId
  }
  const since = Date.parse(item.createdAt) - TRANSCRIPT_CLOCK_SLACK_MS
  return (
    (message.timestamp === null || Number.isNaN(since) || message.timestamp >= since) &&
    userText(message) === item.text.trim()
  )
}

/** Delivered and still owned by a running turn: the transcript, not a bubble, should show it. */
export function isNativeChatQueueItemInFlight(item: NativeChatQueueItem): boolean {
  return item.status === 'submitted' || item.status === 'working' || Boolean(item.merge)
}

/**
 * Sent or failed items the loaded transcript window cannot place. When older history exists,
 * a long turn has pushed its own prompt out of the window; drawn as a bubble it would land
 * below the very output it started, so the caller looks these up in the fuller history. A
 * failed one found there was received after all (a provider may write the prompt, then refuse).
 */
export function nativeChatQueueItemsBeyondWindow(
  snapshot: NativeChatQueueSnapshot | null,
  transcript: readonly NativeChatMessage[],
  olderHistory: boolean
): NativeChatQueueItem[] {
  if (!snapshot || !olderHistory) {
    return []
  }
  return snapshot.items.filter(
    (item) =>
      (isNativeChatQueueItemInFlight(item) || item.status === 'failed') &&
      !transcript.some((message) => isQueueUserMessage(item, message))
  )
}

/** Whether a history read carries this queue item's prompt. */
export function nativeChatHistoryHoldsQueueItem(
  item: NativeChatQueueItem,
  history: readonly NativeChatMessage[]
): boolean {
  return history.some((message) => isQueueUserMessage(item, message))
}
