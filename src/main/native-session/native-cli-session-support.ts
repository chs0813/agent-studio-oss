export type CliFrame = {
  type?: string
  session_id?: unknown
  sessionId?: unknown
  text?: unknown
  result?: unknown
  summary?: unknown
  error?: unknown
  subtype?: unknown
  model?: unknown
  permissionMode?: unknown
  cwd?: unknown
  is_error?: unknown
  isError?: unknown
  origin?: unknown
  message?: { id?: unknown; content?: unknown }
  event?: {
    type?: string
    message?: { id?: unknown }
    delta?: { type?: string; text?: unknown }
  }
}

function stringField(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

export function providerMessageId(frame: CliFrame): string | null {
  const value = frame.event?.message?.id ?? frame.message?.id
  return stringField(value)
}

/** Provider session identity reported by a headless CLI frame, when present. */
export function providerSessionId(frame: CliFrame): string | null {
  return stringField(frame.session_id ?? frame.sessionId)
}

/**
 * A result for a turn the CLI started by itself, such as the notice it queues on resume for a
 * background task the previous process left running. Claude marks these with `origin.kind`;
 * the result of the message Studio sent carries no origin.
 */
export function isInjectedTurnResult(frame: CliFrame): boolean {
  if (frame.type !== 'result' || !frame.origin || typeof frame.origin !== 'object') {
    return false
  }
  const kind = 'kind' in frame.origin ? frame.origin.kind : undefined
  return typeof kind === 'string' && kind !== 'user'
}

export function textFromContent(value: unknown): string {
  if (typeof value === 'string') {
    return value
  }
  if (Array.isArray(value)) {
    return value.map(textFromContent).filter(Boolean).join('')
  }
  if (!value || typeof value !== 'object') {
    return ''
  }
  const record = value as Record<string, unknown>
  return textFromContent(record.text ?? record.content ?? record.data ?? record.value)
}

export function resultError(frame: CliFrame): string | null {
  if (frame.type !== 'result') {
    return null
  }
  const subtype = typeof frame.subtype === 'string' ? frame.subtype : ''
  const failed =
    frame.is_error === true ||
    frame.isError === true ||
    (subtype !== '' && subtype !== 'success' && subtype !== 'completed')
  if (!failed) {
    return null
  }
  return (
    textFromContent(frame.error ?? frame.result ?? frame.summary ?? frame.text) ||
    'Native CLI reported an unsuccessful result'
  )
}

export function frameText(frame: CliFrame): { text: string; replace: boolean } {
  if (
    frame.type === 'stream_event' &&
    frame.event?.type === 'content_block_delta' &&
    frame.event.delta?.type === 'text_delta'
  ) {
    return { text: textFromContent(frame.event.delta.text), replace: false }
  }
  if (frame.type === 'assistant') {
    return { text: textFromContent(frame.message?.content), replace: true }
  }
  if (frame.type === 'text') {
    return { text: textFromContent(frame), replace: false }
  }
  // Why: Grok's streaming-json terminal frame is { type: "end", stopReason: ... }
  if (frame.type === 'end') {
    return { text: '', replace: false }
  }
  if (frame.type === 'result' && resultError(frame)) {
    return { text: '', replace: false }
  }
  if (frame.type === 'result' && !frame.result) {
    return { text: '', replace: false }
  }
  return {
    text: textFromContent(frame.result ?? frame.summary ?? frame.text),
    replace: true
  }
}
