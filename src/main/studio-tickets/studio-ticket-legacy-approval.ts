import type { StudioTicket } from '../../shared/studio-ticket'
import type { StudioTicketStore } from '../collaboration-kernel/studio-ticket-store'

function isUndecidedLegacyStaffing(ticket: StudioTicket): boolean {
  return (
    ticket.approvalOwner !== 'wp16' &&
    (ticket.kind === 'hire' || ticket.kind === 'staffing') &&
    (ticket.status === 'open' || ticket.status === 'waiting') &&
    !ticket.report
  )
}

/**
 * Moves hire and staffing requests filed before unified approvals into them, so they get an
 * approve / decline decision like any new request.
 * Why: these legacy tickets waited for a think-tank lead that never received them, and the
 * pending inbox listed them with nothing but a link. A request the unified owner refuses
 * stays on its legacy path unchanged.
 */
export function adoptLegacyStaffingTickets(
  store: Pick<StudioTicketStore, 'list' | 'update'>,
  request: (ticket: StudioTicket) => unknown
): void {
  for (const legacy of store.list().filter(isUndecidedLegacyStaffing)) {
    const adopted = store.update(legacy.ticketId, (current) => ({
      ...current,
      approvalOwner: 'wp16' as const
    }))
    try {
      request(adopted)
    } catch {
      store.update(legacy.ticketId, (current) => {
        const { approvalOwner: _owner, ...rest } = current
        return rest
      })
      console.warn('[studio-approvals] legacy staffing request kept on its original path')
    }
  }
}
