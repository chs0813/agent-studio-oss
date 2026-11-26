import type { NativeChatMessage } from '../../../../shared/native-chat-types'

/** ACP work that arrived after a prompt settled runs under `<prompt turn>:continued:<n>`. */
function isContinuationTurn(turnId: string | undefined): boolean {
  return !!turnId && turnId.includes(':continued:')
}

/**
 * Why: a turn is everything between two user prompts, so an agent that answered, then woke on
 * its own background task and worked again, had both rounds folded as one. Its first answer sat
 * before the later tools and was folded away as a step. A round boundary is the first row of an
 * ACP continuation turn, or a row marked `agentRoundStart`: by the main process (live, or
 * restored from its round marks when history is read again) or by the list projection, for a
 * row after a hidden harness turn (a Claude task notification) that the list strips.
 */
export function startsAgentRound(
  message: NativeChatMessage,
  previous: NativeChatMessage | undefined
): boolean {
  if (!previous || previous.role === 'user') {
    return false
  }
  if (message.agentRoundStart) {
    return true
  }
  return isContinuationTurn(message.turnId) && message.turnId !== previous.turnId
}
