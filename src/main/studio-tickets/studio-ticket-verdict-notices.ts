import type { StudioTicket } from '../../shared/studio-ticket'
import type { StudioTicketService } from './studio-ticket-service'
import { ticketAcceptedText, ticketDispatchText, ticketEscalatedText } from './studio-ticket-text'

/** Posts what a review verdict means for the people on the original ticket. */
export function postStudioTicketVerdict(
  service: Pick<StudioTicketService, 'post'>,
  ticket: StudioTicket
): void {
  if (ticket.status === 'open' && ticket.dispatch) {
    service.post(
      ticket.dispatch.roomId,
      ticket.dispatch.leadAgentId,
      ticket,
      `returned-${ticket.returns}`,
      ticketDispatchText(ticket)
    )
  }
  // A return or an acceptance starts the next turn of whoever it concerns.
  if (ticket.status === 'accepted' && ticket.dispatch) {
    service.post(
      ticket.dispatch.roomId,
      ticket.dispatch.leadAgentId,
      ticket,
      'accepted',
      ticketAcceptedText(ticket)
    )
  }
  if (ticket.status !== 'escalated') {
    return
  }
  for (const [roomId, agentId] of [
    ...(ticket.dispatch ? [[ticket.dispatch.roomId, ticket.dispatch.leadAgentId] as const] : []),
    ...(ticket.requester.kind === 'agent'
      ? [[ticket.requester.roomId, ticket.requester.agentId] as const]
      : [])
  ]) {
    // Recorded, not addressed: the only instruction is to wait for the user, which needs no turn
    // (2026-11-09 backlog review).
    service.post(roomId, [], ticket, `escalated-${agentId}`, ticketEscalatedText(ticket))
  }
}
