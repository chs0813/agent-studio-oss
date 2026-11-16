import {
  WakeReceiptSchema,
  WakeRequestSchema,
  type WakeReceipt,
  type WakeRequest,
  type WakeState
} from '../../shared/agent-studio/collaboration-kernel-types'
import type { CollaborationDatabase } from './collaboration-kernel-database'
import { withImmediateTransaction } from './collaboration-transaction'
import {
  STUDIO_AGENT_WAKE_BUDGET_EXCEEDED,
  type StudioAgentWakeBudget
} from './studio-agent-wake-budget'

const ACTIVE_STATES: readonly WakeState[] = [
  'requested',
  'accepted',
  'starting',
  'running',
  'unknown'
]
const TERMINAL_STATES = new Set<WakeState>([
  'completed',
  'failed',
  'rejected',
  'expired',
  'cancelled'
])

type WakeRow = {
  wake_id: string
  request_json: string
  receipt_json: string
  state: WakeState
}

export type WakeRequestResult = Readonly<{
  replayed: boolean
  coalesced: boolean
  request: WakeRequest
  receipt: WakeReceipt
}>

export class CollaborationWakeStore {
  constructor(
    private readonly db: CollaborationDatabase,
    private readonly budget?: Pick<StudioAgentWakeBudget, 'admit'>
  ) {}

  request(input: unknown): WakeRequestResult {
    const request = WakeRequestSchema.parse(input)
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const replayRow = this.db
        .prepare(
          'SELECT wake_id, request_json, receipt_json, state FROM wake_requests WHERE idempotency_key = ?'
        )
        .get(request.correlation.idempotencyKey) as WakeRow | undefined
      if (replayRow) {
        const existing = WakeRequestSchema.parse(JSON.parse(replayRow.request_json))
        if (!sameWakeIdentity(existing, request)) {
          throw new Error('collaboration_idempotency_conflict')
        }
        const receipt = WakeReceiptSchema.parse(JSON.parse(replayRow.receipt_json))
        this.db.exec('COMMIT')
        return { replayed: true, coalesced: false, request: existing, receipt }
      }

      const placeholders = ACTIVE_STATES.map(() => '?').join(', ')
      const activeRow = this.db
        .prepare(
          `SELECT wake_id, request_json, receipt_json, state FROM wake_requests
            WHERE target_agent_id = ? AND conversation_key = ?
              AND state IN (${placeholders})
            ORDER BY created_at, wake_id LIMIT 1`
        )
        .get(request.targetAgentId, request.conversationKey, ...ACTIVE_STATES) as
        | WakeRow
        | undefined
      if (activeRow) {
        const activeRequest = WakeRequestSchema.parse(JSON.parse(activeRow.request_json))
        if (sameWakeIntent(activeRequest, request)) {
          const receipt = WakeReceiptSchema.parse({
            schemaVersion: 1,
            wakeId: activeRequest.wakeId,
            targetAgentId: activeRequest.targetAgentId,
            state: 'coalesced',
            attempt: 0,
            coalescedWakeId: request.wakeId,
            updatedAt: request.createdAt
          })
          this.db.exec('COMMIT')
          return { replayed: false, coalesced: true, request: activeRequest, receipt }
        }
        const receipt = WakeReceiptSchema.parse({
          schemaVersion: 1,
          wakeId: request.wakeId,
          targetAgentId: request.targetAgentId,
          state: 'rejected',
          attempt: 0,
          reason: 'collaboration_wake_single_writer_busy',
          updatedAt: request.createdAt
        })
        this.insert(request, receipt)
        this.db.exec('COMMIT')
        return { replayed: false, coalesced: false, request, receipt }
      }

      const admitted =
        request.initiator === 'operator' || (this.budget?.admit(request.targetAgentId) ?? true)
      const receipt = WakeReceiptSchema.parse({
        schemaVersion: 1,
        wakeId: request.wakeId,
        targetAgentId: request.targetAgentId,
        state: admitted ? 'requested' : 'rejected',
        attempt: 0,
        ...(admitted ? {} : { reason: STUDIO_AGENT_WAKE_BUDGET_EXCEEDED }),
        updatedAt: request.createdAt
      })
      this.insert(request, receipt)
      this.db.exec('COMMIT')
      return { replayed: false, coalesced: false, request, receipt }
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  record(input: unknown): WakeReceipt {
    const receipt = WakeReceiptSchema.parse(input)
    return withImmediateTransaction(this.db, () => {
      const current = this.db
        .prepare(
          'SELECT wake_id, request_json, receipt_json, state FROM wake_requests WHERE wake_id = ?'
        )
        .get(receipt.wakeId) as WakeRow | undefined
      if (!current) {
        throw new Error('collaboration_wake_not_found')
      }
      const request = WakeRequestSchema.parse(JSON.parse(current.request_json))
      const currentReceipt = WakeReceiptSchema.parse(JSON.parse(current.receipt_json))
      if (request.targetAgentId !== receipt.targetAgentId) {
        throw new Error('collaboration_wake_identity_conflict')
      }
      if (TERMINAL_STATES.has(currentReceipt.state) && currentReceipt.state !== receipt.state) {
        throw new Error('collaboration_wake_terminal_conflict')
      }
      if (receipt.attempt > request.maxAttempts) {
        throw new Error('collaboration_wake_attempt_limit')
      }
      this.db
        .prepare(
          'UPDATE wake_requests SET state = ?, receipt_json = ?, updated_at = ? WHERE wake_id = ?'
        )
        .run(receipt.state, JSON.stringify(receipt), receipt.updatedAt, receipt.wakeId)
      return receipt
    })
  }

  getReceipt(wakeId: string): WakeReceipt | null {
    const row = this.db
      .prepare('SELECT receipt_json FROM wake_requests WHERE wake_id = ?')
      .get(wakeId) as { receipt_json: string } | undefined
    return row ? WakeReceiptSchema.parse(JSON.parse(row.receipt_json)) : null
  }

  getRequest(wakeId: string): WakeRequest | null {
    const row = this.db
      .prepare('SELECT request_json FROM wake_requests WHERE wake_id = ?')
      .get(wakeId)
    if (!row) {
      return null
    }
    if (typeof row.request_json !== 'string') {
      throw new Error('invalid_wake_request_record')
    }
    return WakeRequestSchema.parse(JSON.parse(row.request_json))
  }

  listRequests(): WakeRequest[] {
    const rows = this.db
      .prepare('SELECT request_json FROM wake_requests ORDER BY created_at, wake_id')
      .all() as { request_json: string }[]
    return rows.map((row) => WakeRequestSchema.parse(JSON.parse(row.request_json)))
  }

  listReconciliation(): WakeRequest[] {
    const placeholders = ACTIVE_STATES.map(() => '?').join(', ')
    const rows = this.db
      .prepare(
        `SELECT request_json FROM wake_requests
          WHERE state IN (${placeholders}) ORDER BY created_at, wake_id`
      )
      .all(...ACTIVE_STATES) as { request_json: string }[]
    return rows.map((row) => WakeRequestSchema.parse(JSON.parse(row.request_json)))
  }

  listUnknownRoomWakes(): WakeRequest[] {
    const rows = this.db
      .prepare(`SELECT request_json FROM wake_requests
        WHERE state = 'unknown' AND json_extract(request_json, '$.completionOwner') = 'room_v2'
        ORDER BY created_at, wake_id`)
      .all()
    return rows.map((row) => {
      if (
        typeof row !== 'object' ||
        row === null ||
        !('request_json' in row) ||
        typeof row.request_json !== 'string'
      ) {
        throw new Error('collaboration_wake_row_invalid')
      }
      return WakeRequestSchema.parse(JSON.parse(row.request_json))
    })
  }

  private insert(request: WakeRequest, receipt: WakeReceipt): void {
    this.db
      .prepare(
        `INSERT INTO wake_requests (
           wake_id, idempotency_key, target_agent_id, conversation_key, purpose,
           correlation_id, causation_id, scope_kind, scope_id, state,
           request_json, receipt_json, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        request.wakeId,
        request.correlation.idempotencyKey,
        request.targetAgentId,
        request.conversationKey,
        request.purpose,
        request.correlation.correlationId,
        request.correlation.causationId ?? null,
        request.correlation.scope.kind,
        request.correlation.scope.id,
        receipt.state,
        JSON.stringify(request),
        JSON.stringify(receipt),
        request.createdAt,
        receipt.updatedAt
      )
  }
}

function sameWakeIdentity(left: WakeRequest, right: WakeRequest): boolean {
  return left.wakeId === right.wakeId && sameWakeIntent(left, right)
}

function sameWakeIntent(left: WakeRequest, right: WakeRequest): boolean {
  return (
    left.targetAgentId === right.targetAgentId &&
    left.conversationKey === right.conversationKey &&
    left.purpose === right.purpose &&
    left.completionOwner === right.completionOwner &&
    left.correlation.correlationId === right.correlation.correlationId &&
    left.correlation.causationId === right.correlation.causationId &&
    left.correlation.scope.kind === right.correlation.scope.kind &&
    left.correlation.scope.id === right.correlation.scope.id
  )
}
