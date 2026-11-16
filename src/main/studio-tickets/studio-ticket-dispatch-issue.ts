import type { StudioTicket } from '../../shared/studio-ticket'
import type {
  StudioTicketDispatchIssue,
  StudioTicketListItem
} from '../../shared/studio-ticket-dispatch-issue'
import type { RoomV2Delivery } from '../../shared/room-v2-types'

/** A message nobody has started on this long after dispatch counts as stuck. */
export const DISPATCH_STUCK_MS = 30 * 60_000

const NOT_STARTED = new Set<RoomV2Delivery['status']>([
  'pending',
  'accepted',
  'wake_requested',
  'unknown'
])

/**
 * What the Room delivery of an open ticket's dispatch message says about it. Only the lead's
 * latest delivery counts, and only while the ticket is still open: once the lead works, delivers
 * or the ticket is reviewed, the dispatch is no longer the problem.
 */
export function readStudioTicketDispatchIssue(
  listDeliveries: ((eventId: string) => RoomV2Delivery[]) | undefined,
  ticket: StudioTicket,
  now: Date
): StudioTicketDispatchIssue | undefined {
  if (ticket.status !== 'open' || !ticket.dispatch || !listDeliveries) {
    return undefined
  }
  const { eventId, leadAgentId } = ticket.dispatch
  const latest = listDeliveries(eventId)
    .filter((delivery) => delivery.agentId === leadAgentId)
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))[0]
  if (!latest) {
    return undefined
  }
  if (latest.status === 'held') {
    return 'held'
  }
  if (latest.status === 'failed') {
    return 'failed'
  }
  return NOT_STARTED.has(latest.status) &&
    now.getTime() - Date.parse(latest.updatedAt) > DISPATCH_STUCK_MS
    ? 'stuck'
    : undefined
}

export function withDispatchIssues(
  tickets: StudioTicket[],
  listDeliveries: ((eventId: string) => RoomV2Delivery[]) | undefined,
  now: Date
): StudioTicketListItem[] {
  return tickets.map((ticket) => {
    const dispatchIssue = readStudioTicketDispatchIssue(listDeliveries, ticket, now)
    return dispatchIssue ? { ...ticket, dispatchIssue } : ticket
  })
}
