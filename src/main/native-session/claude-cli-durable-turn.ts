import type {
  NativeSessionBinding,
  NativeSessionDurableTurnReceipt
} from '../../shared/native-session-adapter-types'
import { resolveSessionFilePath } from '../native-chat/session-file-resolver'
import { readTranscriptTail } from './transcript-tail'

/** Host clocks of the spawn and the CLI's transcript stamp can differ slightly. */
const TURN_START_SKEW_MS = 5_000

type TranscriptEntry = {
  uuid?: unknown
  type?: unknown
  isMeta?: unknown
  timestamp?: unknown
  isApiErrorMessage?: unknown
  error?: unknown
  message?: { id?: unknown; content?: unknown; stop_reason?: unknown }
}

/** Where the turn's prompt sits: after a start time, or before a provider message. */
type TurnAnchor = { kind: 'started'; at: number } | { kind: 'provider'; messageId: string }

function contentParts(entry: TranscriptEntry): { type?: unknown; text?: unknown }[] {
  const content = entry.message?.content
  return Array.isArray(content) ? content : []
}

/** A prompt the operator or a caller typed, not a tool result or a local command echo. */
function promptText(entry: TranscriptEntry): string | null {
  if (entry.type !== 'user' || entry.isMeta === true) {
    return null
  }
  const content = entry.message?.content
  if (typeof content === 'string') {
    return content.includes('<command-name>') || isCliNotice(content) ? null : content
  }
  const parts = contentParts(entry)
  if (parts.some((part) => part.type === 'tool_result')) {
    return null
  }
  const text = parts
    .filter((part) => part.type === 'text' && typeof part.text === 'string')
    .map((part) => String(part.text))
    .join('\n')
  return text && !isCliNotice(text) ? text : null
}

/** The CLI injects background-task notices as user entries inside the running turn. */
function isCliNotice(text: string): boolean {
  return text.trimStart().startsWith('<task-notification>')
}

function startsBefore(lines: readonly string[], startedAt: number): boolean {
  const stamp = lines.slice(0, 50).map((line) => /"timestamp":"([^"]+)"/u.exec(line)?.[1])
  const first = stamp.find((value) => value !== undefined)
  return first !== undefined && Date.parse(first) < startedAt
}

function parseEntries(lines: readonly string[]): TranscriptEntry[] {
  return lines.map((line) => {
    try {
      return line.trim() ? JSON.parse(line) : {}
    } catch {
      return {}
    }
  })
}

function turnAnchor(binding: NativeSessionBinding, turnId: string): TurnAnchor | null {
  const minted = /^native-turn:(.+):(\d+)$/u.exec(turnId)
  if (minted) {
    return minted[1] === binding.sessionId
      ? { kind: 'started', at: Number(minted[2]) - TURN_START_SKEW_MS }
      : null
  }
  // Why: queued sends record the provider message id the CLI reported for the turn.
  return /^msg_[A-Za-z0-9]{8,}$/u.test(turnId) ? { kind: 'provider', messageId: turnId } : null
}

/** Index of the prompt carrying `sent` that opened the anchored turn, or -1. */
function promptIndex(entries: readonly TranscriptEntry[], anchor: TurnAnchor, sent: string) {
  const carries = (entry: TranscriptEntry) => promptText(entry)?.includes(sent) ?? false
  if (anchor.kind === 'started') {
    return entries.findIndex(
      (entry) =>
        typeof entry.timestamp === 'string' &&
        Date.parse(entry.timestamp) >= anchor.at &&
        carries(entry)
    )
  }
  const message = entries.findLastIndex(
    (entry) => entry.type === 'assistant' && entry.message?.id === anchor.messageId
  )
  for (let index = message - 1; index >= 0; index -= 1) {
    if (promptText(entries[index]) !== null) {
      // The nearest prompt before the provider message opened its turn.
      return carries(entries[index]) ? index : -1
    }
  }
  return -1
}

/** The tail reaches the prompt that opened the provider message's turn. */
function hasProviderPrompt(lines: readonly string[], messageId: string): boolean {
  const marker = `"id":"${messageId}"`
  const message = lines.findLastIndex((line) => line.includes(marker))
  if (message <= 0) {
    return false
  }
  const before = parseEntries(lines.slice(0, message))
  return before.some((entry) => promptText(entry) !== null)
}

/**
 * Proves one Claude CLI turn from the session transcript. The turn is either Studio-minted
 * (`native-turn:<session>:<startedMs>`: the first prompt carrying the sent text after it
 * started) or a provider message id (the prompt that opened that message's turn). An assistant
 * message must then end the turn before the next prompt. A provider error that ended the turn
 * (e.g. a rejected credential) is proven as a terminal failure. Anything less is null.
 */
export async function verifyClaudeCliTurn(
  binding: NativeSessionBinding,
  turnId: string,
  text: string,
  transcriptPath?: string | null
): Promise<NativeSessionDurableTurnReceipt | null> {
  const anchor = turnAnchor(binding, turnId)
  const sent = text.trim()
  if (binding.agent !== 'claude' || !anchor || !sent) {
    return null
  }
  const path =
    transcriptPath ??
    (await resolveSessionFilePath(
      'claude',
      binding.sessionId,
      binding.transcriptPath ? { transcriptPath: binding.transcriptPath } : {}
    ))
  if (!path) {
    return null
  }
  let lines: string[]
  try {
    // Why: only the turn's own lines matter; stop once the tail reaches back before it started.
    ;({ lines } = await readTranscriptTail(path, (tail) =>
      anchor.kind === 'started'
        ? startsBefore(tail, anchor.at)
        : hasProviderPrompt(tail, anchor.messageId)
    ))
  } catch {
    return null
  }
  const entries = parseEntries(lines)
  const start = promptIndex(entries, anchor, sent)
  if (start === -1) {
    return null
  }
  let reply: string | null = null
  let messageId: string | undefined
  let progressed = false
  for (const entry of entries.slice(start + 1)) {
    if (promptText(entry) !== null) {
      break
    }
    if (entry.type === 'assistant' && entry.isApiErrorMessage === true) {
      // Why: the CLI's own error text can carry provider detail; only a stable code is kept.
      const code =
        typeof entry.error === 'string' && /^[a-z_]{1,64}$/u.test(entry.error) ? entry.error : null
      return {
        reply: '',
        terminalFailure: true,
        errorCode: code ? `claude_${code}` : 'claude_api_error',
        // Why: a rate limit that arrives before any model output means the prompt did no work and may be sent again.
        ...(code === 'rate_limit' && !progressed ? { notExecuted: true as const } : {})
      }
    }
    if (
      entry.type === 'assistant' ||
      contentParts(entry).some((part) => part.type === 'tool_result')
    ) {
      progressed = true
    }
    if (entry.type === 'assistant' && entry.message?.stop_reason === 'end_turn') {
      const finalText = contentParts(entry)
        .filter((part) => part.type === 'text' && typeof part.text === 'string')
        .map((part) => String(part.text))
        .join('')
        .trim()
      if (finalText) {
        reply = finalText
        messageId = typeof entry.uuid === 'string' && entry.uuid ? entry.uuid : undefined
      }
    }
  }
  return reply ? { reply, ...(messageId ? { messageId } : {}) } : null
}
