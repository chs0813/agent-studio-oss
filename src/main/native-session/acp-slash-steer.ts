import type { AcpActivePrompt } from './acp-session-event-state'
import { sessionUpdateText } from './acp-session-update-text'

/** Hermes' answers to `/steer`; they are command output, not part of the turn's reply. */
const STEER_REPLY = /^(?:⏩ Steer queued|⚠️ Steer failed|No active turn|Usage: \/steer)/

/**
 * Hermes takes a correction into its running turn with its own `/steer` command, sent as a
 * second `session/prompt` while the first is still open; it lands after the current tool call
 * (Hermes ACP `_cmd_steer` → `agent.steer`). ACP v1 itself has no steering method (2026-11).
 */
export class AcpSlashSteer {
  private replies: string[] | null = null

  /** True when this session update is the answer to a pending `/steer` and must not be shown. */
  absorbs(params: Record<string, unknown> | undefined): boolean {
    if (!this.replies) {
      return false
    }
    const { text, role } = sessionUpdateText(params)
    if (role !== 'assistant' || !STEER_REPLY.test(text.trim())) {
      return false
    }
    this.replies.push(text.trim())
    return true
  }

  async steer(
    text: string,
    input: { expectedTurnId?: string; expectedAttemptId?: string },
    owner: {
      active: AcpActivePrompt | null
      live: boolean
      request: (prompt: { type: 'text'; text: string }[]) => Promise<unknown>
    }
  ): Promise<boolean> {
    const { active } = owner
    const sameTurn =
      !!active &&
      (input.expectedTurnId
        ? input.expectedTurnId === active.turnId
        : !!input.expectedAttemptId && active.requestOrigin?.attemptId === input.expectedAttemptId)
    if (!owner.live || !active || active.aborted || active.continuation || !sameTurn) {
      return false
    }
    if (this.replies) {
      return false
    }
    const replies: string[] = []
    this.replies = replies
    const sent = await owner.request([{ type: 'text', text: `/steer ${text}` }]).then(
      () => true,
      () => false
    )
    this.replies = null
    // Only Hermes' own "queued for the active turn" proves the text went into this turn; any
    // other answer (it queued it for later, or ran it as a prompt) cannot be undone or re-sent.
    if (!sent || !replies.some((reply) => reply.startsWith('⏩'))) {
      throw new Error('native_session_append_unverifiable')
    }
    return true
  }
}
