import type { StudioTicket } from './studio-ticket'

/**
 * Why an open ticket's dispatch message has not reached its lead. Derived from the Room
 * delivery of that message, never stored: the delivery is the single source of truth.
 * held: paused (quota) and resumes by itself. failed: the delivery failed and needs a person.
 * stuck: nothing has started long after the message was sent.
 */
export type StudioTicketDispatchIssue = 'held' | 'failed' | 'stuck'

export type StudioTicketListItem = StudioTicket & {
  dispatchIssue?: StudioTicketDispatchIssue
  /** The post's holder is no longer the lead this ticket was dispatched to. */
  leadChanged?: true
}
