import type { StudioApprovalEntry } from '../../shared/studio-approval'
import type { StudioTicket } from '../../shared/studio-ticket'
import type { TicketCaller } from './studio-ticket-service'

/** Connect the original business owners to WP16 without replacing their execution state. */
export type StudioTicketApprovalPort = Readonly<{
  request: (ticket: StudioTicket) => StudioApprovalEntry
  decideHire: (
    caller: Extract<TicketCaller, { kind: 'agent' }>,
    input: unknown
  ) => Promise<StudioTicket>
  decideStaffing: (caller: Extract<TicketCaller, { kind: 'agent' }>, input: unknown) => StudioTicket
}>
