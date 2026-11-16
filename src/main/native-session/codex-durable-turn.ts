import { realpathSync } from 'node:fs'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import { asRecord, extractString } from '../ai-vault/session-scanner-values'

export function sameCodexWorkspace(actual: unknown, expected: string): boolean {
  if (actual === expected) {
    return true
  }
  if (typeof actual !== 'string') {
    return false
  }
  try {
    // Both paths belong to this local native host. Resolve aliases without
    // relaxing the original thread, turn or input proof.
    return realpathSync.native(actual) === realpathSync.native(expected)
  } catch {
    return false
  }
}

/** thread/read proves one exact terminal turn; an assistant message alone does not. */
export function codexDurableTurnReply(
  response: unknown,
  binding: NativeSessionBinding,
  turnId: string,
  expectedText: string
): { reply: string; messageId?: string } | null {
  const thread = asRecord(asRecord(response)?.thread)
  if (
    !thread ||
    thread.id !== binding.sessionId ||
    (binding.cwd && !sameCodexWorkspace(thread.cwd, binding.cwd))
  ) {
    return null
  }
  const turns = Array.isArray(thread.turns)
    ? thread.turns.map(asRecord).filter((turn) => turn?.id === turnId)
    : []
  const turn = turns.length === 1 ? turns[0] : null
  if (!turn || turn.status !== 'completed' || !Array.isArray(turn.items) || turn.error) {
    return null
  }
  const items = turn.items.map(asRecord)
  const users = items.filter((item) => item?.type === 'userMessage')
  const content = users.length === 1 ? users[0]?.content : null
  const text = Array.isArray(content)
    ? content
        .map(asRecord)
        .filter((part) => part?.type === 'text')
        .map((part) => (typeof part?.text === 'string' ? part.text : ''))
        .join('')
    : null
  if (text !== expectedText) {
    return null
  }
  const replies = items.filter(
    (item) =>
      item?.type === 'agentMessage' && (item.phase === 'final_answer' || item.phase === undefined)
  )
  const reply = extractString(replies.at(-1)?.text)
  const messageId = extractString(replies.at(-1)?.id)
  return reply?.trim() ? { reply, ...(messageId ? { messageId } : {}) } : null
}

type CodexRequest = (method: string, params: Record<string, unknown>) => Promise<unknown>

/**
 * Reads thread metadata plus only the newest turns. A long thread's full
 * history can exceed V8's maximum string length in one JSON-RPC frame.
 */
export async function readCodexRecentTurns(
  request: CodexRequest,
  threadId: string
): Promise<unknown> {
  const thread = asRecord(
    asRecord(await request('thread/read', { threadId, includeTurns: false }))?.thread
  )
  if (!thread) {
    return null
  }
  const page = asRecord(
    await request('thread/turns/list', {
      threadId,
      limit: 8,
      sortDirection: 'desc',
      itemsView: 'full'
    })
  )
  const turns = Array.isArray(page?.data) ? page.data : []
  return { thread: { ...thread, turns } }
}
