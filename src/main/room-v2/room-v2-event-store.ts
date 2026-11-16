import {
  readAutomaticApprovalUsage,
  readLatestApprovalRoute,
  readSuperiorApprovalUsage,
  readApprovalDigestGroups,
  readRoomApprovalRecovery,
  readRoomExecutionReviewRecovery,
  readUnresolvedPermissionExecution
} from './room-v2-approval-queries'
import {
  RoomV2EventDraftSchema,
  RoomV2EventSchema,
  type RoomV2Event,
  type RoomV2EventDraft,
  type RoomV2EventPage
} from '../../shared/room-v2-types'
import type { RoomV2Database } from './room-v2-database'
import type { StudioApprovalKind } from '../../shared/studio-approval-policy'
import { assertRoomExists, readJson, readJsonList, type JsonRow } from './room-v2-record-utils'

type SequenceRow = { sequence: number }
type QueryPlanRow = { detail: string }
type AppendResult = { event: RoomV2Event; replayed: boolean }

export class RoomV2EventStore {
  private readonly subscribers = new Map<string, Set<(event: RoomV2Event) => void>>()
  private readonly anyRoomSubscribers = new Set<(event: RoomV2Event) => void>()

  constructor(private readonly db: RoomV2Database) {}
  listRoomApprovalRecovery = (
    roomId: string,
    kind?: Parameters<typeof readRoomApprovalRecovery>[2]
  ) => readRoomApprovalRecovery(this.db, roomId, kind)
  listRoomExecutionReviewRecovery = (roomId: string) =>
    readRoomExecutionReviewRecovery(this.db, roomId)
  unresolvedPermissionExecution = (roomId: string, correlationId: string) =>
    readUnresolvedPermissionExecution(this.db, roomId, correlationId)

  close(): void {
    this.subscribers.clear()
    this.anyRoomSubscribers.clear()
  }

  approvalUsage = (kind: StudioApprovalKind, requesterId: string, at: string) =>
    readAutomaticApprovalUsage(this.db, kind, requesterId, at)

  latestApprovalRoute = (request: RoomV2Event) => readLatestApprovalRoute(this.db, request)

  superiorApprovalUsage = (approverId: string, at: string) =>
    readSuperiorApprovalUsage(this.db, approverId, at)
  approvalDigestGroups = (startAt: string, endAt: string) =>
    readApprovalDigestGroups(this.db, startAt, endAt)

  appendEvent(input: unknown): AppendResult {
    const [result] = this.appendEvents([input])
    if (!result) {
      throw new Error('room_event_append_failed')
    }
    return result
  }

  appendEvents(inputs: readonly unknown[]): AppendResult[] {
    const drafts = inputs.map((input) => RoomV2EventDraftSchema.parse(input))
    let results: AppendResult[]
    this.db.exec('BEGIN IMMEDIATE')
    try {
      results = this.appendWithoutTransaction(drafts)
      this.db.exec('COMMIT')
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
    this.publishCommitted(results)
    return results
  }

  appendWithoutTransaction(drafts: readonly RoomV2EventDraft[]): AppendResult[] {
    const nextSequence = new Map<string, number>()
    const insert = this.db.prepare(
      `INSERT INTO room_events(
         event_id, room_id, sequence, idempotency_key, event_type, event_json, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    return drafts.map((draft) => {
      assertRoomExists(this.db, draft.roomId)
      const replay = this.findByIdentity(draft)
      if (replay) {
        return replay
      }
      let sequence = nextSequence.get(draft.roomId)
      if (sequence === undefined) {
        const latest = this.db
          .prepare(
            'SELECT COALESCE(MAX(sequence), 0) AS sequence FROM room_events WHERE room_id = ?'
          )
          .get(draft.roomId) as SequenceRow
        sequence = latest.sequence + 1
      }
      nextSequence.set(draft.roomId, sequence + 1)
      const event = RoomV2EventSchema.parse({ ...draft, sequence })
      insert.run(
        event.id,
        event.roomId,
        event.sequence,
        event.idempotencyKey,
        event.type,
        JSON.stringify(event),
        event.createdAt
      )
      return { event, replayed: false }
    })
  }

  listEvents(
    roomId: string,
    options: { afterSequence?: number; beforeSequence?: number; limit?: number } = {}
  ): RoomV2EventPage {
    const limit = Math.max(1, Math.min(options.limit ?? 100, 500))
    if (options.beforeSequence !== undefined) {
      const rows = readJsonList(
        this.db,
        `SELECT event_json AS value_json FROM room_events
         WHERE room_id = ? AND sequence < ? ORDER BY sequence DESC LIMIT ?`,
        [roomId, options.beforeSequence, limit],
        RoomV2EventSchema
      ).toReversed()
      return { events: rows, nextAfterSequence: rows.at(-1)?.sequence ?? null }
    }
    const afterSequence = Math.max(0, options.afterSequence ?? 0)
    const rows = readJsonList(
      this.db,
      `SELECT event_json AS value_json FROM room_events
       WHERE room_id = ? AND sequence > ? ORDER BY sequence ASC LIMIT ?`,
      [roomId, afterSequence, limit],
      RoomV2EventSchema
    )
    return { events: rows, nextAfterSequence: rows.at(-1)?.sequence ?? null }
  }

  getByIdempotencyKey(roomId: string, idempotencyKey: string): RoomV2Event | null {
    const row = this.db
      .prepare(
        `SELECT event_json AS value_json FROM room_events
         WHERE room_id = ? AND idempotency_key = ? LIMIT 1`
      )
      .get(roomId, idempotencyKey) as JsonRow | undefined
    return row ? RoomV2EventSchema.parse(JSON.parse(row.value_json)) : null
  }
  findById = (eventId: string): RoomV2Event | null =>
    readJson(
      this.db,
      'SELECT event_json AS value_json FROM room_events WHERE event_id = ?',
      [eventId],
      RoomV2EventSchema
    )

  getById(roomId: string, eventId: string): RoomV2Event | null {
    const row = this.db
      .prepare(
        'SELECT event_json AS value_json FROM room_events WHERE room_id = ? AND event_id = ?'
      )
      .get(roomId, eventId) as JsonRow | undefined
    return row ? RoomV2EventSchema.parse(JSON.parse(row.value_json)) : null
  }

  /**
   * Agent-to-agent requests spent from a grant; for a renewing grant, only those since the
   * operator last wrote in the Room. Why: the discussion cap stops Agents looping on their
   * own; once the operator speaks again the conversation is back under human direction.
   */
  countAgentRequests(roomId: string, grantId: string, sinceOperatorMessage = false): number {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: COUNT(*) always returns exactly one row with a numeric count column.
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS count FROM room_events WHERE room_id = ?
       AND json_extract(event_json, '$.agentExchange.phase') = 'request'
       AND json_extract(event_json, '$.agentExchange.grantId') = ?
       AND (? = 0 OR sequence > COALESCE((
         SELECT MAX(sequence) FROM room_events WHERE room_id = ? AND event_type = 'message'
         AND json_extract(event_json, '$.actor.kind') = 'operator'), 0))`
      )
      .get(roomId, grantId, sinceOperatorMessage ? 1 : 0, roomId) as { count: number }
    return row.count
  }

  listPendingAgentResponses(): RoomV2Event[] {
    return readJsonList(
      this.db,
      `SELECT DISTINCT e.event_json AS value_json FROM room_events e
       INNER JOIN room_deliveries d ON d.event_id = e.event_id
       WHERE d.status = 'pending'
       AND json_extract(e.event_json, '$.agentExchange.phase') = 'response'`,
      [],
      RoomV2EventSchema
    )
  }

  subscribe(roomId: string, listener: (event: RoomV2Event) => void): () => void {
    const listeners = this.subscribers.get(roomId) ?? new Set()
    listeners.add(listener)
    this.subscribers.set(roomId, listeners)
    return () => {
      listeners.delete(listener)
      if (listeners.size === 0) {
        this.subscribers.delete(roomId)
      }
    }
  }

  /** Every committed event of every Room, including Rooms created after subscribing. */
  subscribeAll(listener: (event: RoomV2Event) => void): () => void {
    this.anyRoomSubscribers.add(listener)
    return () => {
      this.anyRoomSubscribers.delete(listener)
    }
  }

  /** Publish only after the transaction owning these rows has committed. */
  publishCommitted(results: readonly AppendResult[]): void {
    for (const result of results) {
      if (!result.replayed) {
        this.notify(result.event)
      }
    }
  }

  explainCursorQuery(): string {
    const rows = this.db
      .prepare(
        `EXPLAIN QUERY PLAN SELECT event_json FROM room_events
         WHERE room_id = ? AND sequence > ? ORDER BY sequence ASC LIMIT ?`
      )
      .all('room-1', 1, 50) as QueryPlanRow[]
    return rows.map((row) => row.detail).join('\n')
  }

  private findByIdentity(draft: RoomV2EventDraft): AppendResult | null {
    const row = this.db
      .prepare(
        `SELECT event_json AS value_json FROM room_events
         WHERE event_id = ? OR (room_id = ? AND idempotency_key = ?) LIMIT 1`
      )
      .get(draft.id, draft.roomId, draft.idempotencyKey) as JsonRow | undefined
    if (!row) {
      return null
    }
    const event = RoomV2EventSchema.parse(JSON.parse(row.value_json))
    const { sequence: _sequence, ...persistedDraft } = event
    if (JSON.stringify(persistedDraft) !== JSON.stringify(draft)) {
      throw new Error('room_event_idempotency_conflict')
    }
    return { event, replayed: true }
  }

  private notify(event: RoomV2Event): void {
    for (const listener of [
      ...(this.subscribers.get(event.roomId) ?? []),
      ...this.anyRoomSubscribers
    ]) {
      try {
        void Promise.resolve(listener(structuredClone(event))).catch(() => {
          console.error('[room-v2] event subscriber failed', { type: event.type })
        })
      } catch {
        console.error('[room-v2] event subscriber failed', { type: event.type })
      }
    }
  }
}
