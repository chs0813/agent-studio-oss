import type { NativeSessionEvent } from '../../shared/native-session-adapter-types'
import type { NativeChatMessage } from '../../shared/native-chat-types'

export function selectNativeWorkflowAssistantMessage(
  frames: readonly NativeSessionEvent[],
  turnId: string,
  exactSessionTurn: boolean
): NativeChatMessage | null {
  const messages = frames.flatMap((frame) => [
    ...(frame.messages ?? []),
    ...(frame.message ? [frame.message] : [])
  ])
  const assistant = messages.filter((message) => message.role === 'assistant')
  return (
    assistant.findLast((message) => message.turnId === turnId) ??
    (exactSessionTurn ? assistant.at(-1) : undefined) ??
    null
  )
}
