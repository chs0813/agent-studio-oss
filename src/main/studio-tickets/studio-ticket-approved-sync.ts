import type { StudioTicketApprovalDependencies } from './studio-ticket-approvals'
import type { StudioTicket } from '../../shared/studio-ticket'
import type { RoomV2Event } from '../../shared/room-v2-types'

export function decideSynchronousTicketApproval(
  deps: StudioTicketApprovalDependencies,
  ticket: StudioTicket,
  decision: RoomV2Event
): void {
  if (ticket.kind === 'proposal') {
    deps.requests.decideApprovedProposal(ticket.ticketId, decision)
    return
  }
  const staffing = deps.staffing()
  if (!staffing) {
    throw new Error('studio_staffing_owner_unavailable')
  }
  staffing.decideApproved(ticket.ticketId, decision)
}
