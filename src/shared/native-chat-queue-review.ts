import type { NativeChatMessage } from './native-chat-types'
import { stripStudioPromptDecorations } from './studio-prompt-decorations'

export type NativeChatQueueReviewVerdict =
  /** The message is in the original session and an answer follows it. */
  | 'completed'
  /** The message reached the session but nothing answered it. */
  | 'interrupted'
  /** The session has no trace of the message. */
  | 'not_sent'
  /** The same text appears more than once, or there is no history to read. */
  | 'uncertain'

export type NativeChatQueueReviewEvidence = { id: string; role: 'user' | 'assistant'; text: string }

const EVIDENCE_ROWS = 4

function rowText(message: NativeChatMessage): string {
  return message.blocks
    .map((block) => (block.type === 'text' && !block.presentation ? block.text : ''))
    .join('')
    .trim()
}

/**
 * Reads the original session's history for one message whose outcome is unknown. Only an
 * exact, single match counts: the same text sent twice cannot say which send is which, so
 * that case stays with the person reviewing.
 */
export function reviewQueuedMessageAgainstHistory(
  text: string | null,
  history: readonly NativeChatMessage[] | null
): { verdict: NativeChatQueueReviewVerdict; evidence: NativeChatQueueReviewEvidence[] } {
  const rows = (history ?? []).flatMap((message) => {
    const role = message.role === 'user' || message.role === 'assistant' ? message.role : null
    const body = role === 'user' ? stripStudioPromptDecorations(rowText(message)) : rowText(message)
    return role && body ? [{ id: message.id, role, text: body.trim() }] : []
  })
  const evidence = rows.slice(-EVIDENCE_ROWS)
  const wanted = text?.trim()
  if (!history || !wanted) {
    return { verdict: 'uncertain', evidence }
  }
  const matches = rows.flatMap((row, index) =>
    row.role === 'user' && row.text === wanted ? [index] : []
  )
  if (matches.length === 0) {
    return { verdict: 'not_sent', evidence }
  }
  if (matches.length > 1) {
    return { verdict: 'uncertain', evidence }
  }
  const answered = rows.slice(matches[0]! + 1).some((row) => row.role === 'assistant')
  return { verdict: answered ? 'completed' : 'interrupted', evidence }
}
