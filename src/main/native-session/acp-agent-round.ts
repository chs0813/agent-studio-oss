import type { NativeChatMessage } from '../../shared/native-chat-types'
import { recordAgentRoundBoundary } from '../native-chat/native-chat-agent-round-marks'

/**
 * Why: an agent that answered and then woke on its own background task starts a new round, but
 * no ACP history keeps that boundary (session/load replays only prompts and output). Each event
 * state tracks the answer that closed the last turn, records it when a continuation opens, and
 * flags the continuation's first row so the live chat and a reopened chat agree.
 */
export class AcpAgentRounds {
  private lastAnswer = ''
  /** The ACP session id from its updates; a new session's binding holds only a launch id. */
  private observedSessionId: string | undefined

  constructor(private readonly agent: string) {}

  observe(params: Record<string, unknown> | undefined): void {
    if (typeof params?.sessionId === 'string' && params.sessionId) {
      this.observedSessionId = params.sessionId
    }
  }

  settled(answer: string, error?: string): void {
    this.lastAnswer = error ? '' : answer
  }

  /** The agent resumed on its own; `preferred` overrides the observed id when the reader keys
   *  history by something else (OpenClaw reads by its binding's session key). */
  opened(fallback: string, preferred?: string): void {
    recordAgentRoundBoundary(
      this.agent,
      preferred || this.observedSessionId || fallback,
      this.lastAnswer
    )
  }
}

/** Marks a continuation's first row (and its later frames) as the start of an agent round. */
export function markRound(
  active: { continuation?: true; roundStartId?: string },
  message: NativeChatMessage
): NativeChatMessage {
  if (!active.continuation) {
    return message
  }
  active.roundStartId ??= message.id
  return message.id === active.roundStartId ? { ...message, agentRoundStart: true } : message
}
