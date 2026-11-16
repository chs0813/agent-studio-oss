import type { NativeChatBlock, NativeChatMessage } from '../../../../shared/native-chat-types'

/**
 * A Claude tool call carries no lifecycle `state`, and its result arrives as a later row. While
 * the turn is running every state-less call of that turn reads as "still running", so each earlier
 * step kept saying "Running …" until the turn ended or the chat was reopened from the transcript.
 * A call whose result is already in the conversation is finished; mark it so only the call still
 * waiting for its result reads as running.
 */
export function markResolvedToolCalls(messages: readonly NativeChatMessage[]): NativeChatMessage[] {
  const resolved = new Set<string>()
  for (const message of messages) {
    for (const block of message.blocks) {
      if (block.type === 'tool-result' && block.callId) {
        resolved.add(block.callId)
      }
    }
  }
  if (resolved.size === 0) {
    return [...messages]
  }
  const isPending = (block: NativeChatBlock): boolean =>
    block.type === 'tool-call' &&
    block.state === undefined &&
    block.callId !== undefined &&
    resolved.has(block.callId)
  return messages.map((message) => {
    if (!message.blocks.some(isPending)) {
      return message
    }
    return {
      ...message,
      blocks: message.blocks.map((block) =>
        block.type === 'tool-call' && isPending(block)
          ? { ...block, state: 'completed' as const }
          : block
      )
    }
  })
}
