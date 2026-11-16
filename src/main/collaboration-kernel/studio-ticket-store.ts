import { z } from 'zod'
import { StudioTicketSchema, type StudioTicket } from '../../shared/studio-ticket'
import type { CollaborationDatabase } from './collaboration-kernel-database'
import { withImmediateTransaction } from './collaboration-transaction'

const RowSchema = z.object({ ticket_json: z.string() })

export function migrateStudioTickets(db: CollaborationDatabase): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS studio_tickets (
      ticket_id TEXT PRIMARY KEY,
      ticket_json TEXT NOT NULL,
      dispatch_room_id TEXT,
      requester_room_id TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_studio_tickets_dispatch ON studio_tickets(dispatch_room_id);
    CREATE INDEX IF NOT EXISTS idx_studio_tickets_requester ON studio_tickets(requester_room_id);
  `)
}

function parse(row: unknown): StudioTicket {
  return StudioTicketSchema.parse(JSON.parse(RowSchema.parse(row).ticket_json))
}

/** Durable tickets between departments; each change rewrites the whole record in one transaction. */
export class StudioTicketStore {
  private readonly listeners = new Set<() => void>()
  constructor(private readonly db: CollaborationDatabase) {}

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private notifyCommitted(): void {
    for (const listener of this.listeners) {
      try {
        void Promise.resolve(listener()).catch(() =>
          console.error('[studio] ticket subscriber failed')
        )
      } catch {
        console.error('[studio] ticket subscriber failed')
      }
    }
  }

  get(ticketId: string): StudioTicket | null {
    const row = this.db
      .prepare('SELECT ticket_json FROM studio_tickets WHERE ticket_id = ?')
      .get(ticketId)
    return row ? parse(row) : null
  }

  /** Every ticket touching a Room, as the department doing it or as the one that asked. */
  list(roomId?: string): StudioTicket[] {
    const rows = roomId
      ? this.db
          .prepare(
            'SELECT ticket_json FROM studio_tickets WHERE dispatch_room_id = ? OR requester_room_id = ? ORDER BY created_at, ticket_id'
          )
          .all(roomId, roomId)
      : this.db
          .prepare('SELECT ticket_json FROM studio_tickets ORDER BY created_at, ticket_id')
          .all()
    return rows.map(parse)
  }

  /** Insert once; a replay with the same id returns what is stored. */
  create(input: StudioTicket): { ticket: StudioTicket; replayed: boolean } {
    const ticket = StudioTicketSchema.parse(input)
    const result = withImmediateTransaction(this.db, () => {
      const existing = this.get(ticket.ticketId)
      if (existing) {
        return { ticket: existing, replayed: true }
      }
      this.write(ticket, 'INSERT')
      return { ticket, replayed: false }
    })
    if (!result.replayed) {
      this.notifyCommitted()
    }
    return result
  }

  /** Apply a change to the current record; the change sees and may refuse the latest state. */
  update(ticketId: string, change: (current: StudioTicket) => StudioTicket): StudioTicket {
    const result = withImmediateTransaction(this.db, () => {
      const current = this.get(ticketId)
      if (!current) {
        throw new Error('studio_ticket_not_found')
      }
      const next = StudioTicketSchema.parse(change(current))
      this.write(next, 'UPDATE')
      return next
    })
    this.notifyCommitted()
    return result
  }

  private write(ticket: StudioTicket, mode: 'INSERT' | 'UPDATE'): void {
    const requesterRoom = ticket.requester.kind === 'agent' ? ticket.requester.roomId : null
    const values = [
      JSON.stringify(ticket),
      ticket.dispatch?.roomId ?? null,
      requesterRoom,
      ticket.ticketId
    ]
    if (mode === 'INSERT') {
      this.db
        .prepare(
          'INSERT INTO studio_tickets (ticket_json, dispatch_room_id, requester_room_id, ticket_id, created_at) VALUES (?, ?, ?, ?, ?)'
        )
        .run(...values, ticket.createdAt)
    } else {
      this.db
        .prepare(
          'UPDATE studio_tickets SET ticket_json = ?, dispatch_room_id = ?, requester_room_id = ? WHERE ticket_id = ?'
        )
        .run(...values)
    }
  }
}
