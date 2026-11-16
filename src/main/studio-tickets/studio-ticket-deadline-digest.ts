import { createHash } from 'node:crypto'
import type { StudioTicket } from '../../shared/studio-ticket'
import type { StudioTicketService } from './studio-ticket-service'
import { studioTicketEventId } from './studio-ticket-event-identity'

type Dependencies = Pick<ConstructorParameters<typeof StudioTicketService>[0], 'rooms'>
type Entry = { ticket: StudioTicket; step: string; text: string; body: string }

const DIGEST_LINES = 40

/**
 * One deadline pass wakes each recipient at most once.
 *
 * Each ticket's reminder is still recorded in its Room under its own idempotent ID, so it is never
 * repeated and stays readable in context. Only the digest addressed to the recipient starts a turn.
 * Why: the first pass after the deadline feature shipped found every old ticket overdue at once,
 * and one wake per ticket fed the 2026-11-08 cascade.
 *
 * Order: the digest is posted before the per-ticket records. A reminder whose record exists has
 * therefore been in a digest; if the process stops in between, the next pass finds the records
 * missing and sends them again rather than losing them (cross-review finding).
 */
export class StudioTicketDeadlineDigest {
  private readonly pending = new Map<
    string,
    { roomId: string; agentId: string; entries: Entry[] }
  >()

  constructor(
    private readonly deps: Dependencies,
    private readonly service: Pick<StudioTicketService, 'post'>
  ) {}

  record(
    roomId: string,
    agentId: string | null,
    ticket: StudioTicket,
    step: string,
    text: string,
    body: string
  ): void {
    if (this.deps.rooms.getEventById(roomId, studioTicketEventId(ticket.ticketId, step))) {
      return
    }
    if (!agentId) {
      // Nobody to wake (the operator reads the Room): record it right away.
      this.service.post(roomId, [], ticket, step, body)
      return
    }
    const key = JSON.stringify([roomId, agentId])
    const group = this.pending.get(key) ?? { roomId, agentId, entries: [] }
    group.entries.push({ ticket, step, text, body })
    this.pending.set(key, group)
  }

  send(): void {
    for (const { roomId, agentId, entries } of this.pending.values()) {
      const steps = entries.map((entry) => [entry.ticket.ticketId, entry.step])
      const step = `deadline-digest-${createHash('sha256')
        .update(JSON.stringify([agentId, steps]))
        .digest('hex')
        .slice(0, 32)}`
      const lines = entries
        .slice(0, DIGEST_LINES)
        .map((entry) => `- ${entry.ticket.title}｜${entry.ticket.ticketId}｜${entry.text}`)
      const more =
        entries.length > DIGEST_LINES
          ? `\n另有 ${entries.length - DIGEST_LINES} 张，见本群记录。`
          : ''
      this.service.post(
        roomId,
        [agentId],
        entries[0].ticket,
        step,
        `【工单期限汇总｜${entries.length} 张】以下工单的期限提醒已逐条记在本群，详情见各条记录。请按工单逐一处理；已处理的可忽略。\n${lines.join('\n')}${more}`
      )
      for (const entry of entries) {
        this.service.post(roomId, [], entry.ticket, entry.step, entry.body)
      }
    }
    this.pending.clear()
  }
}
