import type { NativeSessionSendOptions } from '../../shared/native-session-adapter-types'
import type { NativeCliAgent } from './native-cli-session-args'
import {
  compileClaudeStreamJsonInput,
  serializeClaudeStreamJsonInput
} from './native-session-attachment-codec'

/** Stream-JSON stdin for an interactive Claude turn or one with attachments; null when plain text suffices. */
export function prepareNativeCliTurnInput(
  agent: NativeCliAgent,
  text: string,
  options?: NativeSessionSendOptions,
  interactive = false
): Promise<{ text: string; stdin: string }> | { text: string; stdin: string } | null {
  const attachments = options?.attachments ?? []
  if (attachments.length === 0 && !interactive) {
    return null
  }
  if (agent !== 'claude') {
    throw new Error('native_cli_attachments_unsupported')
  }
  // Re-check the revocable send guard before reading any user-selected file.
  if (attachments.length > 0) {
    options?.beforeSend()
  }
  if (attachments.length === 0) {
    return { text, stdin: serializeClaudeStreamJsonInput(text ? [{ type: 'text', text }] : []) }
  }
  return compileClaudeStreamJsonInput(text, attachments).then((stdin) => ({ text, stdin }))
}
