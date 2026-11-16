import type { NativeChatMessage } from './native-chat-types'

/** Claude's compact boundary is the system row whose text block uses this presentation. */
export function isClaudeCompactBoundaryMessage(message: NativeChatMessage): boolean {
  return message.blocks.some(
    (block) => block.type === 'text' && block.presentation === 'compaction'
  )
}

/**
 * Byte offset of the archive that sits before a tail window which itself starts
 * at a compact boundary. Absent when the window is an ordinary tail.
 */
export function compactArchiveBeforeOffset(
  messages: readonly NativeChatMessage[],
  hasMore: boolean,
  beforeOffset: number
): number | null {
  const first = messages[0]
  if (!hasMore || beforeOffset <= 0 || !first || !isClaudeCompactBoundaryMessage(first)) {
    return null
  }
  return beforeOffset
}
