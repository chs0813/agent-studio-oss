import type { NativeChatMessage } from '../../shared/native-chat-types'
import {
  compactWindowStart,
  isClaudeCompactBoundaryMessage
} from '../../shared/native-chat-compact-boundary'

type TailEntry = { message: NativeChatMessage; offset: number }

/**
 * Keep a Claude end-of-file tail from the latest compact boundary onward. When the
 * compaction fell inside a turn, keep that turn from its prompt: cutting at the boundary
 * would leave the turn's summary with only the steps after the compaction.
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
  const start = compactWindowStart(selected.map((entry) => entry.message))
  // A boundary opening the selection is the old no-cut case; a kept prompt at 0 still
  // fronts a compaction window whose archive lies before it.
  if (start < 0 || (start === 0 && isClaudeCompactBoundaryMessage(selected[0].message))) {
    return { entries: selected, archiveBefore: false }
  }
  const entries = selected.slice(start)
  return { entries, archiveBefore: (entries[0]?.offset ?? 0) > 0 }
}
