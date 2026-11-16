import type { StudioTicket } from '../../shared/studio-ticket'

type RotatedTicket = Pick<StudioTicket, 'ticketId' | 'kind' | 'status' | 'dispatch'>

type Dependencies = {
  tickets: { list(): RotatedTicket[]; subscribe(listener: () => void): () => void }
  /** Active members of a Room. */
  members: (roomId: string) => { agentId: string; status: string }[]
  /** Opens a new native session for the member's next message; throws while it is answering. */
  renew: (roomId: string, agentId: string) => void
}

const WORKING = new Set<string>(['waiting', 'open', 'delivered', 'escalated'])

/**
 * Gives a department's members a fresh native session once their work is accepted. A ticket's
 * context lives in the ticket and in memory, so carrying one long conversation across tickets only
 * makes every later turn re-read it (and rebuild it after a pause). The lead keeps its session: it
 * holds the department's running thread. Routine runs are left out; they recur daily.
 */
export class StudioTicketSessionRotation {
  private readonly seenAccepted = new Set<string>()
  private stop: (() => void) | null = null

  constructor(private readonly deps: Dependencies) {}

  start(): () => void {
    for (const ticket of this.deps.tickets.list()) {
      if (ticket.status === 'accepted') {
        this.seenAccepted.add(ticket.ticketId)
      }
    }
    this.stop = this.deps.tickets.subscribe(() => this.check())
    return () => this.stop?.()
  }

  check(): void {
    const all = this.deps.tickets.list()
    for (const ticket of all) {
      if (ticket.status !== 'accepted' || this.seenAccepted.has(ticket.ticketId)) {
        continue
      }
      this.seenAccepted.add(ticket.ticketId)
      const dispatch = ticket.dispatch
      if (ticket.kind === 'routine' || !dispatch) {
        continue
      }
      const stillWorking = all.some(
        (other) =>
          other.dispatch?.roomId === dispatch.roomId &&
          other.kind !== 'routine' &&
          WORKING.has(other.status)
      )
      if (stillWorking) {
        continue
      }
      for (const member of this.deps.members(dispatch.roomId)) {
        if (member.status === 'active' && member.agentId !== dispatch.leadAgentId) {
          try {
            this.deps.renew(dispatch.roomId, member.agentId)
          } catch {
            // Busy or gone: it keeps this session and is renewed after a later ticket.
          }
        }
      }
    }
  }
}
