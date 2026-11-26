import type { NativeChatMessage } from '../../shared/native-chat-types'
import { stripStudioPromptDecorations } from '../../shared/studio-prompt-decorations'

/** One text message a standard ACP session projects. */
export function nativeMessage(
  id: string,
  role: NativeChatMessage['role'],
  text: string
): NativeChatMessage {
  return {
    id,
    role,
    blocks: [{ type: 'text', text }],
    timestamp: Date.now(),
    source: 'hook'
  }
}

/** The text and role an ACP message update carries, if it is one. */
export function sessionUpdateText(params: Record<string, unknown> | undefined): {
  text: string
  replace: boolean
  role: NativeChatMessage['role'] | null
  messageId?: string
} {
  const value = params?.update ?? params?.sessionUpdate
  const update = isAcpObject(value) ? value : params
  const kind = String(update?.sessionUpdate ?? update?.type ?? '')
  if (
    !['agent_message_chunk', 'agent_message', 'user_message_chunk', 'user_message'].includes(kind)
  ) {
    return { text: '', replace: false, role: null }
  }
  const content = update?.content ?? update?.message ?? update?.text
  const text = textFromValue(content)
  const role = kind.startsWith('user_') ? 'user' : 'assistant'
  const messageId = typeof update?.messageId === 'string' ? update.messageId : undefined
  return {
    text,
    replace: kind === 'agent_message' || kind === 'user_message',
    role,
    ...(messageId ? { messageId } : {})
  }
}

function textFromValue(value: unknown): string {
  if (typeof value === 'string') {
    return value
  }
  if (Array.isArray(value)) {
    return value.map(textFromValue).filter(Boolean).join('')
  }
  if (!isAcpObject(value)) {
    return ''
  }
  return textFromValue(value.text ?? value.content ?? value.value)
}

function isAcpObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object'
}

/** Replayed user rows show the user's words, not what Studio added for the Agent. */
export function cleanReplay(messages: NativeChatMessage[]): void {
  for (const message of messages) {
    if (message.role === 'user') {
      message.blocks = message.blocks.map((block) =>
        block.type === 'text' ? { ...block, text: stripStudioPromptDecorations(block.text) } : block
      )
    }
  }
}
