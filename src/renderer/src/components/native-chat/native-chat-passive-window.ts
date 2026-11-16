import type { NativeChatMessage } from '../../../../shared/native-chat-types'

/**
 * Earliest time a passive queue row (a room notice or another Agent's reply) may carry and still
 * be drawn. Why: those rows live in the queue, not the transcript, so after a compaction cuts the
 * window to a few rows every older notice would otherwise crowd out the conversation itself.
 * They come back when the person loads the earlier history they belong to.
 */
export function nativeChatPassiveWindowStart(
  transcript: readonly NativeChatMessage[],
  olderHistory: boolean
): number {
  if (!olderHistory) {
    return Number.NEGATIVE_INFINITY
  }
  const earliest = transcript.reduce(
    (min, message) => Math.min(min, message.timestamp ?? Number.POSITIVE_INFINITY),
    Number.POSITIVE_INFINITY
  )
  return Number.isFinite(earliest) ? earliest : Number.NEGATIVE_INFINITY
}
