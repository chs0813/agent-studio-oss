import type { NativeChatMessage } from '../../shared/native-chat-types'
import { isClaudeCompactBoundaryMessage } from '../../shared/native-chat-compact-boundary'

type TailEntry = { message: NativeChatMessage; offset: number }

/**
 * Keep a Claude end-of-file tail from the latest compact boundary onward.
 * An explicit end offset is an archive page and is left intact: cutting it
 * would hide the pre-compaction messages that page exists to show.
 */
export function cutTailAtLatestCompactBoundary<T extends TailEntry>(
  selected: T[],
  endOffset: number | undefined
): { entries: T[]; archiveBefore: boolean } {
  if (endOffset !== undefined) {
    return { entries: selected, archiveBefore: false }
  }
  let boundaryIndex = -1
  for (let index = selected.length - 1; index >= 0; index -= 1) {
    const entry = selected[index]
    if (entry && isClaudeCompactBoundaryMessage(entry.message)) {
      boundaryIndex = index
      break
    }
  }
  if (boundaryIndex <= 0) {
    return { entries: selected, archiveBefore: false }
  }
  const entries = selected.slice(boundaryIndex)
  return { entries, archiveBefore: (entries[0]?.offset ?? 0) > 0 }
}
