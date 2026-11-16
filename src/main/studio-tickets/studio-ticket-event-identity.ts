import { createHash } from 'node:crypto'

/** Existing original Room event identity, shared by writers and source readers. */
export function studioTicketEventId(ticketId: string, step: string): string {
  return `room-ticket-${createHash('sha256').update(`${ticketId}:${step}`).digest('hex').slice(0, 32)}`
}
