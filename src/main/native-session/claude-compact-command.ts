import type { CliFrame } from './native-cli-session-support'

export function isClaudeCompactCommand(text: string): boolean {
  return /^\/compact(?:\s|$)/u.test(text.trim())
}

export function isClaudeCompactCompletion(frame: CliFrame): boolean {
  return (
    !frame.error &&
    frame.is_error !== true &&
    frame.isError !== true &&
    ((frame.type === 'system' && frame.subtype === 'compact_boundary') ||
      (frame.type === 'result' && frame.subtype === 'success' && frame.is_error === false) ||
      (frame.type === 'user' && isClaudeCompactOutput(frame.message?.content)))
  )
}

export function isClaudeCompactOutput(content: unknown): boolean {
  return (
    typeof content === 'string' &&
    /<local-command-stdout>Compacted(?:\s|<\/local-command-stdout>)/u.test(content)
  )
}
