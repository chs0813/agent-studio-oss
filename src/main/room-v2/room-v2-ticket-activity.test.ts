import { expect, it } from 'vitest'
import { RoomV2Repository } from './room-v2-repository'
import { openRoomV2Database } from './room-v2-database'
import { readRoomTicketActivity } from './room-v2-ticket-activity'

it('reads only the ticket correlation and ignores later unrelated Room messages', () => {
  const rooms = new RoomV2Repository(':memory:')
  const at = '2026-10-30T00:00:00Z'
  try {
    rooms.createRoom({
      schemaVersion: 2,
      id: 'room',
      idempotencyKey: 'room',
      kind: 'group',
      title: 'Department',
      status: 'active',
      defaultPolicy: 'mention_only',
      createdBy: { kind: 'operator', id: 'operator' },
      createdAt: at,
      updatedAt: at
    })
    for (const [id, correlationId, createdAt] of [
      ['dispatch', 'ticket', at],
      ['reply', 'ticket', '2026-10-30T01:00:00Z'],
      ['unrelated', 'other', '2026-10-31T12:00:00Z']
    ]) {
      rooms.appendEvent({
        schemaVersion: 2,
        id,
        roomId: 'room',
        idempotencyKey: id,
        type: 'message',
        actor: { kind: 'operator', id: 'operator' },
        correlationId,
        body: 'content is not in the projection',
        createdAt
      })
    }
    expect(
      rooms.readTicketActivity([
        {
          ticketId: 'ticket',
          requester: { kind: 'operator' },
          dispatch: { roomId: 'room', eventId: 'dispatch', leadAgentId: 'lead' }
        }
      ])
    ).toEqual([
      { ticketId: 'ticket', roomId: 'room', eventId: 'reply', at: '2026-10-30T01:00:00Z' }
    ])
  } finally {
    rooms.close()
  }
})

it('has an indexed bounded lookup and supports an empty ticket list', () => {
  const db = openRoomV2Database(':memory:')
  try {
    const plan = db
      .prepare(
        `EXPLAIN QUERY PLAN SELECT event_id, created_at FROM room_events WHERE room_id = ? AND json_extract(event_json, '$.correlationId') = ? ORDER BY sequence DESC LIMIT 1`
      )
      .all('room', 'ticket')
    expect(JSON.stringify(plan)).toContain('idx_room_events_ticket_activity')
    expect(readRoomTicketActivity(db, [])).toEqual([])
  } finally {
    db.close()
  }
})
