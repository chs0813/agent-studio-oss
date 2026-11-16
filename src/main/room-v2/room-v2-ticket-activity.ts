import { z } from 'zod'
import type { StudioTicket } from '../../shared/studio-ticket'
import type { StudioTicketActivity } from '../../shared/studio-ops-dashboard'
import type { RoomV2Database } from './room-v2-database'

export type RoomTicketActivityInput = readonly Pick<
  StudioTicket,
  'ticketId' | 'dispatch' | 'requester'
>[]
const rowSchema = z.object({ event_id: z.string(), created_at: z.string() })

/** One indexed, bounded correlation lookup per related Room; unrelated conversation never resets age. */
export function readRoomTicketActivity(
  db: RoomV2Database,
  tickets: RoomTicketActivityInput
): StudioTicketActivity[] {
  const latest = db.prepare(`SELECT event_id, created_at FROM room_events
    WHERE room_id = ? AND json_extract(event_json, '$.correlationId') = ?
    ORDER BY sequence DESC LIMIT 1`)
  return tickets.flatMap((ticket): StudioTicketActivity[] => {
    const roomIds = new Set([
      ...(ticket.dispatch ? [ticket.dispatch.roomId] : []),
      ...(ticket.requester.kind === 'agent' ? [ticket.requester.roomId] : [])
    ])
    let result: StudioTicketActivity | null = null
    for (const roomId of roomIds) {
      const row = latest.get(roomId, ticket.ticketId)
      if (!row) {
        continue
      }
      const event = rowSchema.parse(row)
      if (!result || Date.parse(event.created_at) > Date.parse(result.at)) {
        result = {
          ticketId: ticket.ticketId,
          roomId,
          eventId: event.event_id,
          at: event.created_at
        }
      }
    }
    return result ? [result] : []
  })
}
