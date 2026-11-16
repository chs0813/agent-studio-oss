import type { StudioTicket } from '../../shared/studio-ticket'
import type { StudioPendingActionCandidate } from '../../shared/studio-pending-actions'

export function readPendingTicketActions(
  tickets: readonly StudioTicket[],
  describeAgent: (id: string) => string | null
): StudioPendingActionCandidate[] {
  return tickets.flatMap((ticket): StudioPendingActionCandidate[] => {
    const legacyReview =
      (ticket.kind === 'hire' || ticket.kind === 'staffing') &&
      ticket.approvalOwner !== 'wp16' &&
      ['waiting', 'open'].includes(ticket.status)
    const vacantPost = ticket.status === 'waiting' && ticket.waitingReason === 'post_vacant'
    if (!legacyReview && !vacantPost && ticket.status !== 'escalated') {
      return []
    }
    return [
      {
        id: ticket.ticketId,
        priority: 'blocking',
        actor:
          ticket.requester.kind === 'agent'
            ? describeAgent(ticket.requester.agentId) || 'Studio'
            : 'Studio',
        location: ticket.department,
        summary: ticket.title,
        createdAt: ticket.createdAt,
        target: {
          kind: 'ticket',
          ticketId: ticket.ticketId,
          roomId:
            ticket.dispatch?.roomId ??
            (ticket.requester.kind === 'agent' ? ticket.requester.roomId : null),
          ...(ticket.status === 'escalated' ? { reviewable: true } : {})
        }
      }
    ]
  })
}
