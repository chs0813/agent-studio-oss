import {
  isPassiveNativeChatNotice,
  type NativeChatQueueItem
} from '../../../../shared/native-chat-message-queue'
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

/**
 * Passive rows (room notices, private-message statuses) the conversation already holds or that
 * cannot be placed in it. Why: a notice folded into a later prompt reached the Agent as part of
 * that prompt, and when the transcript carries no times (Antigravity) an old notice could not be
 * sorted in, so it sat under the newest reply as if it had just arrived.
 */
export function nativeChatHiddenPassiveNotices(
  items: readonly NativeChatQueueItem[],
  transcript: readonly NativeChatMessage[],
  olderHistory: boolean
): Set<string> {
  const hidden = new Set(items.flatMap((item) => item.notificationContext?.itemIds ?? []))
  const windowStart = nativeChatPassiveWindowStart(transcript, olderHistory)
  for (const item of items) {
    if (isPassiveNativeChatNotice(item) && Date.parse(item.createdAt) < windowStart) {
      hidden.add(item.id)
    }
  }
  if (!transcript.some((message) => message.timestamp === null)) {
    return hidden
  }
  const lastSettled = items.reduce(
    (latest, item) =>
      !isPassiveNativeChatNotice(item) && item.turnId && item.status !== 'queued'
        ? Math.max(latest, Date.parse(item.createdAt) || Number.NEGATIVE_INFINITY)
        : latest,
    Number.NEGATIVE_INFINITY
  )
  for (const item of items) {
    if (isPassiveNativeChatNotice(item) && Date.parse(item.createdAt) < lastSettled) {
      hidden.add(item.id)
    }
  }
  return hidden
}
