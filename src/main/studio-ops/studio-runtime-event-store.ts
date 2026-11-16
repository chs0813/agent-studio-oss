import { createHash, randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { RoomV2Database } from '../room-v2/room-v2-database'
import {
  StudioRuntimeEventSchema,
  defaultStudioOpsParameters,
  type StudioRuntimeEvent,
  type StudioRuntimeEventInput,
  type StudioOpsParameters
} from '../../shared/studio-runtime-events'

const rowSchema = z.object({ event_json: z.string() })
export function migrateStudioRuntimeEvents(db: RoomV2Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS studio_runtime_events (
    sequence INTEGER PRIMARY KEY AUTOINCREMENT, event_id TEXT NOT NULL UNIQUE,
    at TEXT NOT NULL, kind TEXT NOT NULL, object_id TEXT NOT NULL,
    agent_id TEXT, state TEXT NOT NULL, event_json TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_studio_runtime_time ON studio_runtime_events(at DESC, sequence DESC);
  CREATE INDEX IF NOT EXISTS idx_studio_runtime_object ON studio_runtime_events(kind, object_id, sequence DESC);
  CREATE INDEX IF NOT EXISTS idx_studio_runtime_agent ON studio_runtime_events(agent_id, state, at);`)
}

/** Metadata only. Failed diagnostics must never abort an owner's operation. */
export class StudioRuntimeEventStore {
  private readonly listeners = new Set<(events?: readonly StudioRuntimeEvent[]) => void>()
  private readonly pendingEvents: StudioRuntimeEvent[] = []
  private pending = false
  constructor(
    private readonly db: RoomV2Database,
    private readonly now = Date.now
  ) {}

  append(input: StudioRuntimeEventInput, transitionOnly = true): StudioRuntimeEvent | null {
    try {
      const event = StudioRuntimeEventSchema.parse({
        agentId: null,
        roomId: null,
        sessionId: null,
        ticketId: null,
        reason: null,
        ...input,
        id: randomUUID(),
        at: input.at ?? new Date(this.now()).toISOString()
      })
      if (transitionOnly) {
        const previous = this.latest(event.kind, event.objectId)
        if (previous?.state === event.state && previous.reason === event.reason) {
          return previous
        }
      }
      this.db
        .prepare(`INSERT INTO studio_runtime_events
        (event_id, at, kind, object_id, agent_id, state, event_json) VALUES (?, ?, ?, ?, ?, ?, ?)`)
        .run(
          event.id,
          event.at,
          event.kind,
          event.objectId,
          event.agentId,
          event.state,
          JSON.stringify(event)
        )
      this.changed(event)
      return event
    } catch {
      console.error('[studio] runtime event unavailable')
      return null
    }
  }

  get(id: string): StudioRuntimeEvent | null {
    const row = this.db
      .prepare('SELECT event_json FROM studio_runtime_events WHERE event_id = ?')
      .get(id)
    return row ? this.parse(row) : null
  }

  latest(kind: StudioRuntimeEvent['kind'], objectId: string): StudioRuntimeEvent | null {
    try {
      const row = this.db
        .prepare(`SELECT event_json FROM studio_runtime_events
      WHERE kind = ? AND object_id = ? ORDER BY sequence DESC LIMIT 1`)
        .get(kind, objectId)
      return row ? this.parse(row) : null
    } catch {
      return null
    }
  }

  list(
    options: {
      after?: string
      before?: string
      kind?: StudioRuntimeEvent['kind']
      limit?: number
    } = {}
  ): StudioRuntimeEvent[] {
    const limit = Math.max(1, Math.min(50_000, options.limit ?? 500))
    return this.db
      .prepare(`SELECT event_json FROM studio_runtime_events
      WHERE at >= ? AND at < ? ${options.kind ? 'AND kind = ?' : ''}
      ORDER BY at DESC, sequence DESC LIMIT ?`)
      .all(
        options.after ?? '',
        options.before ?? '9999',
        ...(options.kind ? [options.kind] : []),
        limit
      )
      .map((row) => this.parse(row))
  }

  failures(since: string): { agentId: string; count: number }[] {
    return z.array(z.object({ agentId: z.string(), count: z.number() })).parse(
      this.db
        .prepare(
          `SELECT agent_id AS agentId, COUNT(*) AS count FROM studio_runtime_events
       WHERE agent_id IS NOT NULL AND state = 'failed' AND kind IN ('queue', 'delivery') AND at >= ?
       GROUP BY agent_id`
        )
        .all(since)
    )
  }

  cleanup(settings: StudioOpsParameters = defaultStudioOpsParameters()): void {
    try {
      const cutoff = new Date(this.now() - settings.retentionDays * 86_400_000).toISOString()
      this.db.prepare('DELETE FROM studio_runtime_events WHERE at < ?').run(cutoff)
      this.db
        .prepare(`DELETE FROM studio_runtime_events WHERE sequence NOT IN
        (SELECT sequence FROM studio_runtime_events ORDER BY at DESC, sequence DESC LIMIT ?)`)
        .run(settings.eventLimit)
    } catch {
      console.error('[studio] runtime event cleanup unavailable')
    }
  }

  reserveNotification(objectId: string, cooldownMs: number): boolean {
    try {
      const previous = this.latest('notification', objectId)
      if (previous && this.now() - Date.parse(previous.at) < cooldownMs) {
        return false
      }
      return (
        this.append({ kind: 'notification', level: 'info', objectId, state: 'reserved' }, false) !==
        null
      )
    } catch {
      return false
    }
  }

  /** Notifications already sent for one object, read from the log so a restart does not resend. */
  notificationHistory(objectId: string): { count: number; lastAt: number } | null {
    try {
      const row = z.object({ count: z.number(), lastAt: z.string().nullable() }).parse(
        this.db
          .prepare(`SELECT COUNT(*) AS count, MAX(at) AS lastAt FROM studio_runtime_events
        WHERE kind = 'notification' AND object_id = ?`)
          .get(objectId)
      )
      return row.count && row.lastAt ? { count: row.count, lastAt: Date.parse(row.lastAt) } : null
    } catch {
      return null
    }
  }

  diagnosticDay(day: string): { day: string; events: StudioRuntimeEvent[]; truncated: boolean } {
    const start = z.iso.date().parse(day)
    const before = new Date(Date.parse(start) + 86_400_000).toISOString()
    const events = this.list({ after: `${start}T00:00:00.000Z`, before, limit: 50_000 })
    return { day, truncated: events.length === 50_000, events: redactRuntimeEvents(events, day) }
  }

  subscribe(listener: (events?: readonly StudioRuntimeEvent[]) => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }
  close(): void {
    this.listeners.clear()
    this.pendingEvents.length = 0
  }
  private parse(row: unknown): StudioRuntimeEvent {
    return StudioRuntimeEventSchema.parse(JSON.parse(rowSchema.parse(row).event_json))
  }
  private changed(event?: StudioRuntimeEvent): void {
    if (event) {
      this.pendingEvents.push(event)
    }
    if (this.pending) {
      return
    }
    this.pending = true
    queueMicrotask(() => {
      this.pending = false
      const events = this.pendingEvents.splice(0)
      for (const listener of this.listeners) {
        try {
          listener(events)
        } catch {
          console.error('[studio] runtime event subscriber failed')
        }
      }
    })
  }
}

export function redactRuntimeEvents(
  events: readonly StudioRuntimeEvent[],
  day: string
): StudioRuntimeEvent[] {
  const anonymous = (value: string | null) =>
    value === null
      ? null
      : createHash('sha256').update(`${day}:${value}`).digest('hex').slice(0, 16)
  return events.map((event) => ({
    ...event,
    objectId: anonymous(event.objectId) ?? '',
    agentId: anonymous(event.agentId),
    roomId: anonymous(event.roomId),
    sessionId: anonymous(event.sessionId),
    ticketId: anonymous(event.ticketId),
    approvalPolicyChange: undefined,
    operation: undefined,
    approvalDigest: event.approvalDigest
      ? {
          ...event.approvalDigest,
          groups: event.approvalDigest.groups.map((group) => ({
            ...group,
            decidedBy:
              group.decidedBy === 'operator' || group.decidedBy === 'auto'
                ? group.decidedBy
                : (anonymous(group.decidedBy) ?? '')
          }))
        }
      : undefined
  }))
}
