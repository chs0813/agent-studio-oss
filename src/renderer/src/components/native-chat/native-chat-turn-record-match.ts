import { isTextBlock, type NativeChatMessage } from '../../../../shared/native-chat-types'

/** Every assembled row under its turn key. Arrays are replaced, never mutated, so a
 *  shallow Map copy (the discarded-render guard) stays independent. */
export type NativeChatTurnIndex = Map<string, readonly NativeChatMessage[]>

export function indexTurnRecord(
  byTurn: NativeChatTurnIndex,
  key: string,
  message: NativeChatMessage
): void {
  byTurn.set(key, [...(byTurn.get(key) ?? []), message])
}

export function unindexTurnRecord(
  byTurn: NativeChatTurnIndex,
  key: string,
  message: NativeChatMessage
): void {
  const rest = (byTurn.get(key) ?? []).filter((entry) => entry.id !== message.id)
  if (rest.length > 0) {
    byTurn.set(key, rest)
  } else {
    byTurn.delete(key)
  }
}

export function normalizedText(message: NativeChatMessage): string {
  return message.blocks
    .filter(isTextBlock)
    .map((block) => block.text)
    .join(' ')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

function callIds(message: NativeChatMessage): Set<string> {
  const ids = new Set<string>()
  for (const block of message.blocks) {
    if ((block.type === 'tool-call' || block.type === 'tool-result') && block.callId) {
      ids.add(block.callId)
    }
  }
  return ids
}

/** The same call, or the same text where one copy may be a streamed prefix. */
function isSameContent(a: NativeChatMessage, b: NativeChatMessage, digest: DigestOf): boolean {
  const aCalls = callIds(a)
  const bCalls = callIds(b)
  if (aCalls.size > 0 || bCalls.size > 0) {
    return [...aCalls].some((id) => bCalls.has(id)) || digest(a) === digest(b)
  }
  const aText = normalizedText(a)
  const bText = normalizedText(b)
  if (aText === bText) {
    return aText !== '' || digest(a) === digest(b)
  }
  return aText !== '' && bText !== '' && (aText.startsWith(bText) || bText.startsWith(aText))
}

const CROSS_SOURCE_CLOCK_TOLERANCE_MS = 3000

function closeInTime(a: NativeChatMessage, b: NativeChatMessage): boolean {
  return (
    a.timestamp === null ||
    b.timestamp === null ||
    Math.abs(a.timestamp - b.timestamp) <= CROSS_SOURCE_CLOCK_TOLERANCE_MS
  )
}

type DigestOf = (message: NativeChatMessage) => string

/**
 * The already-assembled row the incoming one is another copy of, if any.
 * A provider turn holds several distinct same-role rows (commentary then the
 * answer, one row per tool call), so a shared turn id alone is not identity:
 * the copy must carry the same content. Across sources a live reply may still
 * differ from its recorded final text, so a text row from another source that is
 * close in time remains the same reply. Without a turn id the key is already the
 * content, and only a copy from another source collapses (#10).
 */
export function findTurnCounterpart(
  candidates: readonly NativeChatMessage[],
  message: NativeChatMessage,
  digest: DigestOf
): NativeChatMessage | undefined {
  if (!message.turnId) {
    return candidates.findLast((entry) => entry.source !== message.source)
  }
  const sameTurn = candidates.filter((entry) => entry.turnId === message.turnId)
  return (
    sameTurn.findLast((entry) => isSameContent(entry, message, digest)) ??
    sameTurn.findLast(
      (entry) =>
        entry.source !== message.source &&
        callIds(entry).size === 0 &&
        callIds(message).size === 0 &&
        closeInTime(entry, message)
    )
  )
}
