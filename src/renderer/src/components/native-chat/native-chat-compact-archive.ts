import type { NativeChatMessage } from '../../../../shared/native-chat-types'
import { compactArchiveBeforeOffset } from '../../../../shared/native-chat-compact-boundary'

const archiveOffsets = new WeakMap<{ current: number }, number>()

/** Remember the byte offset of the archive behind a compact-boundary window. */
export function rememberCompactArchiveOffset(
  limit: { current: number },
  offset: number | null
): void {
  if (offset === null || offset <= 0) {
    archiveOffsets.delete(limit)
    return
  }
  archiveOffsets.set(limit, offset)
}

export function compactArchiveOffset(limit: { current: number }): number | undefined {
  return archiveOffsets.get(limit)
}

export function noteClaudeTailPage(
  limit: { current: number },
  result:
    | { messages?: readonly NativeChatMessage[]; hasMore?: boolean; beforeOffset?: number }
    | null
    | undefined,
  messageCount: number,
  setHasMore: (value: boolean) => void,
  hasMoreFromCount: (count: number, requestedLimit: number) => boolean
): void {
  const hasMore =
    typeof result?.hasMore === 'boolean'
      ? result.hasMore
      : hasMoreFromCount(messageCount, limit.current)
  setHasMore(hasMore)
  rememberCompactArchiveOffset(
    limit,
    compactArchiveBeforeOffset(result?.messages ?? [], hasMore, result?.beforeOffset ?? 0)
  )
}
