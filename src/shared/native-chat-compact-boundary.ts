import type { NativeChatMessage } from './native-chat-types'

/** Claude's compact boundary is the system row whose text block uses this presentation. */
export function isClaudeCompactBoundaryMessage(message: NativeChatMessage): boolean {
  return message.blocks.some(
    (block) => block.type === 'text' && block.presentation === 'compaction'
  )
}

/**
 * Whether a compaction at `boundaryIndex` fell inside a turn: the work after it continues
 * without a new prompt. Rows after a boundary still to be written prove nothing yet.
 */
export function isMidTurnCompaction(
  messages: readonly Pick<NativeChatMessage, 'role'>[],
  boundaryIndex: number
): boolean {
  const next = messages.slice(boundaryIndex + 1).find((message) => message.role !== 'system')
  return next !== undefined && next.role !== 'user'
}

/**
 * Start of the window kept from the latest compact boundary onward. A compaction inside a
 * turn keeps that turn from its prompt, so the turn's steps fold as one run instead of
 * only those after the compaction. -1 when there is no boundary.
 */
export function compactWindowStart(messages: readonly NativeChatMessage[]): number {
  const boundaryIndex = messages.findLastIndex(isClaudeCompactBoundaryMessage)
  if (boundaryIndex <= 0 || !isMidTurnCompaction(messages, boundaryIndex)) {
    return boundaryIndex
  }
  const promptIndex = messages.findLastIndex(
    (message, index) => index < boundaryIndex && message.role === 'user'
  )
  return promptIndex === -1 ? boundaryIndex : promptIndex
}

/**
 * Byte offset of the archive that sits before a tail window which itself starts
 * at a compact boundary (or at the prompt of the turn a compaction fell inside).
 * Absent when the window is an ordinary tail.
 */
export function compactArchiveBeforeOffset(
  messages: readonly NativeChatMessage[],
  hasMore: boolean,
  beforeOffset: number
): number | null {
  const first = messages[0]
  if (!hasMore || beforeOffset <= 0 || !first || !startsCompactWindow(messages)) {
    return null
  }
  return beforeOffset
}

function startsCompactWindow(messages: readonly NativeChatMessage[]): boolean {
  if (isClaudeCompactBoundaryMessage(messages[0])) {
    return true
  }
  if (messages[0].role !== 'user') {
    return false
  }
  const boundaryIndex = messages.findIndex(isClaudeCompactBoundaryMessage)
  return (
    boundaryIndex > 0 &&
    !messages.slice(1, boundaryIndex).some((message) => message.role === 'user') &&
    isMidTurnCompaction(messages, boundaryIndex)
  )
}
