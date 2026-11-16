import type { CliFrame } from './native-cli-session-support'
import { textFromContent } from './native-cli-session-support'
import { extractClaudePtyResetMetadata } from '../rate-limits/claude-pty-reset-parser'

/** Explicit provider error codes only; ordinary assistant text is not quota evidence. */
export function hasClaudeQuotaEvidence(frame: CliFrame): boolean {
  return (frame.type === 'assistant' || frame.type === 'result') && frame.error === 'rate_limit'
}

/** Only these complete protocol frames can precede a proven pre-execution quota refusal. */
export function isClaudePreExecutionQuotaFrame(frame: CliFrame): boolean {
  if (frame.type === 'system' && frame.subtype === 'init') {
    return true
  }
  if (frame.type === 'result') {
    return frame.is_error === true
  }
  if (frame.type !== 'assistant' || !hasClaudeQuotaEvidence(frame)) {
    return false
  }
  const content = frame.message?.content
  return (
    content === undefined ||
    typeof content === 'string' ||
    (Array.isArray(content) &&
      content.every(
        (block) => typeof block === 'object' && block !== null && block.type === 'text'
      ))
  )
}

export function claudeQuotaResetAt(frame: CliFrame): string | undefined {
  if (!hasClaudeQuotaEvidence(frame)) {
    return undefined
  }
  const text = textFromContent(frame.message?.content ?? frame.result ?? frame.text)
  const metadata = extractClaudePtyResetMetadata(
    text.split('\n'),
    () => true,
    () => false
  )
  return metadata.resetsAt === null ? undefined : new Date(metadata.resetsAt).toISOString()
}
