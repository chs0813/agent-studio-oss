import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import {
  WorkflowReviewDispatchIntentClaimSchema,
  WorkflowReviewDispatchIntentCreateSchema,
  WorkflowReviewDispatchIntentSchema,
  WorkflowReviewDispatchIntentTransitionSchema,
  WorkflowReviewIntentRoundSchema,
  type WorkflowReviewDispatchIntent
} from '../../shared/agent-studio/workflow-review-intent'
import type { CollaborationDatabase } from './collaboration-kernel-database'
import { withImmediateTransaction } from './collaboration-transaction'
import { assertOrganizationTaskAdmission } from './organization-task-admission'
import {
  TicketMemberTaskStateSchema,
  type TicketMemberTaskState
} from '../../shared/studio-ticket-member-task'

const rowSchema = z.object({
  intent_json: z.string(),
  creation_json: z.string(),
  claim_json: z.string().nullable(),
  transition_json: z.string().nullable()
})

/** Persists host evidence, not authentication or execution; no method sends provider work. */
export class WorkflowReviewIntentStore {
  constructor(private readonly db: CollaborationDatabase) {}

  create(input: unknown): { replayed: boolean; intent: WorkflowReviewDispatchIntent } {
    const request = WorkflowReviewDispatchIntentCreateSchema.parse(input)
    return withImmediateTransaction(this.db, () => {
      const existing = this.row(request.intentId)
      assertOrganizationTaskAdmission(this.db, request, Boolean(existing))
      if (existing) {
        const original = WorkflowReviewDispatchIntentCreateSchema.parse(
          JSON.parse(existing.creation_json)
        )
        if (!isDeepStrictEqual(original, request)) {
          throw new Error('workflow_review_intent_idempotency_conflict')
        }
        return { replayed: true, intent: this.parse(existing) }
      }
      if (
        this.db
          .prepare('SELECT 1 FROM workflow_review_intents WHERE contract_id = ? AND round = ?')
          .get(request.contractId, request.round)
      ) {
        throw new Error('workflow_review_intent_round_conflict')
      }
      if (
        this.db
          .prepare('SELECT 1 FROM workflow_review_intents WHERE idempotency_key = ?')
          .get(request.idempotencyKey)
      ) {
        throw new Error('workflow_review_intent_key_conflict')
      }
      const intent = WorkflowReviewDispatchIntentSchema.parse({
        ...request,
        status: 'pending',
        updatedAt: request.createdAt
      })
      this.db
        .prepare(
          'INSERT INTO workflow_review_intents (intent_id, contract_id, round, status, idempotency_key, creation_json, intent_json, created_at, updated_at, organization_task_grant_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
        )
        .run(
          request.intentId,
          request.contractId,
          request.round,
          intent.status,
          request.idempotencyKey,
          JSON.stringify(request),
          JSON.stringify(intent),
          intent.createdAt,
          intent.updatedAt,
          request.organizationTask?.grantId ?? null
        )
      return { replayed: false, intent }
    })
  }

  get(intentId: string): WorkflowReviewDispatchIntent | null {
    const row = this.row(intentId)
    return row ? this.parse(row) : null
  }

  getByContractRound(contractId: string, round: number): WorkflowReviewDispatchIntent | null {
    WorkflowReviewIntentRoundSchema.parse(round)
    const row = this.db
      .prepare('SELECT * FROM workflow_review_intents WHERE contract_id = ? AND round = ?')
      .get(contractId, round)
    return row ? this.parse(rowSchema.parse(row)) : null
  }

  list(): WorkflowReviewDispatchIntent[] {
    return this.db
      .prepare('SELECT * FROM workflow_review_intents ORDER BY created_at, intent_id')
      .all()
      .map((row) => this.parse(rowSchema.parse(row)))
  }

  countOrganizationTasks(grantId: string): number {
    return z
      .object({ count: z.number() })
      .parse(
        this.db
          .prepare(
            'SELECT COUNT(*) AS count FROM workflow_review_intents WHERE organization_task_grant_id = ? AND round = 0'
          )
          .get(grantId)
      ).count
  }

  updateTicketState(
    intentId: string,
    input:
      | TicketMemberTaskState
      | ((current: WorkflowReviewDispatchIntent) => TicketMemberTaskState),
    updatedAt: string
  ) {
    return withImmediateTransaction(this.db, () => {
      const current = this.get(intentId)
      if (!current?.ticketTask) {
        throw new Error('studio_task_not_found')
      }
      const state = TicketMemberTaskStateSchema.parse(
        typeof input === 'function' ? input(current) : input
      )
      if (current.ticketState?.decision) {
        if (
          !isDeepStrictEqual(current.ticketState.decision, state.decision) ||
          current.ticketState.phase !== state.phase ||
          !isDeepStrictEqual(current.ticketState.result, state.result)
        ) {
          throw new Error('studio_task_decision_conflict')
        }
      }
      if (
        state.decision &&
        (state.decision.taskId !== current.contractId || state.decision.round !== current.round)
      ) {
        throw new Error('studio_task_decision_round_mismatch')
      }
      const next = WorkflowReviewDispatchIntentSchema.parse({
        ...current,
        ticketState: state,
        updatedAt
      })
      this.db
        .prepare(
          'UPDATE workflow_review_intents SET intent_json = ?, updated_at = ? WHERE intent_id = ?'
        )
        .run(JSON.stringify(next), updatedAt, intentId)
      return next
    })
  }

  claim(input: unknown): { replayed: boolean; intent: WorkflowReviewDispatchIntent } {
    const claim = WorkflowReviewDispatchIntentClaimSchema.parse(input)
    return withImmediateTransaction(this.db, () => {
      const row = this.row(claim.intentId)
      if (!row) {
        throw new Error('workflow_review_intent_not_found')
      }
      const current = this.parse(row)
      const next = WorkflowReviewDispatchIntentSchema.parse({
        ...current,
        status: 'claimed',
        workflowRunId: claim.workflowRunId,
        claimIdempotencyKey: claim.idempotencyKey,
        claim,
        updatedAt: claim.claimedAt
      })
      if (row.claim_json !== null) {
        const original = WorkflowReviewDispatchIntentClaimSchema.parse(JSON.parse(row.claim_json))
        if (!isDeepStrictEqual(original, claim)) {
          throw new Error('workflow_review_intent_claim_conflict')
        }
        return { replayed: true, intent: current }
      }
      if (current.status !== 'pending') {
        throw new Error('workflow_review_intent_state_conflict')
      }
      if (
        this.db
          .prepare('SELECT 1 FROM workflow_review_intents WHERE workflow_run_id = ?')
          .get(claim.workflowRunId)
      ) {
        throw new Error('workflow_review_intent_run_conflict')
      }
      this.db
        .prepare(
          'UPDATE workflow_review_intents SET status = ?, workflow_run_id = ?, claim_json = ?, intent_json = ?, updated_at = ? WHERE intent_id = ?'
        )
        .run(
          next.status,
          next.workflowRunId!,
          JSON.stringify(claim),
          JSON.stringify(next),
          next.updatedAt,
          next.intentId
        )
      return { replayed: false, intent: next }
    })
  }

  transition(input: unknown): { replayed: boolean; intent: WorkflowReviewDispatchIntent } {
    const request = WorkflowReviewDispatchIntentTransitionSchema.parse(input)
    return withImmediateTransaction(this.db, () => {
      const row = this.row(request.intentId)
      if (!row) {
        throw new Error('workflow_review_intent_not_found')
      }
      const current = this.parse(row)
      if (current.workflowRunId !== request.workflowRunId) {
        throw new Error('workflow_review_intent_run_conflict')
      }
      const allowed =
        (request.expected === 'claimed' && ['dispatched', 'uncertain'].includes(request.next)) ||
        (request.expected === 'uncertain' && request.next === 'dispatched')
      if (!allowed) {
        throw new Error('workflow_review_intent_transition_denied')
      }
      if (
        row.transition_json !== null &&
        isDeepStrictEqual(JSON.parse(row.transition_json), request) &&
        current.status === request.next
      ) {
        return { replayed: true, intent: current }
      }
      if (current.status !== request.expected) {
        throw new Error('workflow_review_intent_state_conflict')
      }
      const next = WorkflowReviewDispatchIntentSchema.parse({
        ...current,
        status: request.next,
        updatedAt: request.updatedAt
      })
      this.db
        .prepare(
          'UPDATE workflow_review_intents SET status = ?, transition_json = ?, intent_json = ?, updated_at = ? WHERE intent_id = ?'
        )
        .run(
          next.status,
          JSON.stringify(request),
          JSON.stringify(next),
          next.updatedAt,
          next.intentId
        )
      return { replayed: false, intent: next }
    })
  }

  private row(intentId: string) {
    const row = this.db
      .prepare('SELECT * FROM workflow_review_intents WHERE intent_id = ?')
      .get(intentId)
    return row ? rowSchema.parse(row) : null
  }

  private parse(row: z.infer<typeof rowSchema>): WorkflowReviewDispatchIntent {
    return WorkflowReviewDispatchIntentSchema.parse(JSON.parse(row.intent_json))
  }
}
