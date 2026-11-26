import type { NativeSessionEvent } from '../../shared/native-session-adapter-types'
import {
  STUDIO_DM_REPLY_INSTRUCTION,
  type StudioDirectMessage
} from '../../shared/studio-direct-message'
import type { StudioDirectMessageHost } from './studio-direct-message-host'

/** The id suffix an ACP continuation turn carries; see AcpContinuationTurns. */
const CONTINUATION_SUFFIX = /:continued:\d+$/
const REMEMBERED_REQUEST_TURNS = 200

type FollowUpDeps = {
  get: (dmId: string) => StudioDirectMessage | undefined
  host: Pick<StudioDirectMessageHost, 'send'>
  isClosed: () => boolean
}

/**
 * Why: Antigravity answered a private message with a progress note ("running tests, will commit
 * and write D4_交付.md"), ended the turn, then did the work in a continuation turn. The sender
 * only ever receives a request turn's final answer, so the completion never reached them. When a
 * continuation of a private-message request turn finishes with an answer, that answer goes to
 * the sender as a follow-up reply, once per continuation.
 */
export class DirectMessageFollowUps {
  private readonly requestTurns = new Map<string, string>()
  private readonly answers = new Map<string, string>()

  constructor(private readonly deps: FollowUpDeps) {}

  /** The recipient turn that answered a private message. */
  noteRequestTurn(turnId: string, dmId: string): void {
    this.requestTurns.delete(turnId)
    this.requestTurns.set(turnId, dmId)
    for (const oldest of this.requestTurns.keys()) {
      if (this.requestTurns.size <= REMEMBERED_REQUEST_TURNS) {
        break
      }
      this.requestTurns.delete(oldest)
    }
  }

  observe(event: NativeSessionEvent): void {
    const message = event.message
    // OpenClaw's live messages name their turn only on the event's lifecycle.
    const answerTurn = message?.turnId ?? event.lifecycle?.turnId
    if (message?.role === 'assistant' && answerTurn && this.owner(answerTurn)) {
      const text = message.blocks
        .flatMap((block) => (block.type === 'text' ? [block.text] : []))
        .join('')
      this.answers.set(answerTurn, text)
    }
    const lifecycle = event.lifecycle
    if (!lifecycle || lifecycle.state === 'working' || !this.owner(lifecycle.turnId)) {
      return
    }
    const answer = this.answers.get(lifecycle.turnId)?.trim()
    this.answers.delete(lifecycle.turnId)
    if (lifecycle.state !== 'completed' || !answer) {
      return
    }
    const dmId = this.owner(lifecycle.turnId)
    const row = dmId ? this.deps.get(dmId) : undefined
    if (!row?.fromBinding || this.deps.isClosed()) {
      return
    }
    void this.deps.host
      .send(
        row.fromBinding,
        `【私信补充回复｜来自 ${row.toName}｜回复 ${row.dmId}】\n${answer}\n${STUDIO_DM_REPLY_INSTRUCTION}`,
        `studio-dm:${row.dmId}:follow-up:${lifecycle.turnId}`,
        {
          kind: 'agent_direct',
          fromAgentId: row.toAgentId,
          fromName: row.toName,
          dmId: row.dmId,
          direction: 'reply'
        }
      )
      .catch((error: unknown) => {
        console.warn('[studio-dm] follow-up reply was not queued', error)
      })
  }

  private owner(turnId: string): string | undefined {
    if (!CONTINUATION_SUFFIX.test(turnId)) {
      return undefined
    }
    return this.requestTurns.get(turnId.replace(CONTINUATION_SUFFIX, ''))
  }
}
