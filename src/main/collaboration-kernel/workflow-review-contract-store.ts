import { z } from 'zod'
import {
  WorkflowReviewContractCreateRequestSchema,
  WorkflowReviewContractSchema,
  WorkflowReviewContractTransitionRequestSchema,
  type WorkflowReviewContract,
  type WorkflowReviewContractTransitionRequest
} from '../../shared/agent-studio/workflow-review-contract'
import type { CollaborationDatabase } from './collaboration-kernel-database'
import { withImmediateTransaction } from './collaboration-transaction'

const ContractRowSchema = z.object({ contract_id: z.string(), contract_json: z.string() }).strict()
const TransitionReplayRowSchema = z
  .object({
    operation: z.string(),
    actorId: z.string(),
    refId: z.string().nullable(),
    expectedDraftRefId: z.string().nullable(),
    contract_json: z.string()
  })
  .strict()

export class WorkflowReviewContractStore {
  constructor(private readonly db: CollaborationDatabase) {}

  create(input: unknown): { replayed: boolean; contract: WorkflowReviewContract } {
    const request = WorkflowReviewContractCreateRequestSchema.parse(input)
    return withImmediateTransaction(this.db, () => {
      const existing = this.find(request.contractId)
      if (existing) {
        const same =
          existing.workflowRunId === request.workflowRunId &&
          existing.workflowId === request.workflowId &&
          existing.roomId === request.roomId &&
          JSON.stringify(existing.workflowBinding) === JSON.stringify(request.workflowBinding) &&
          existing.initialDraftRefId === request.draftRefId &&
          existing.maxRework === request.maxRework &&
          existing.createdAt === request.createdAt &&
          JSON.stringify(existing.participants) === JSON.stringify(request.participants)
        if (!same) {
          throw new Error('workflow_review_contract_conflict')
        }
        return { replayed: true, contract: existing }
      }
      const contract = WorkflowReviewContractSchema.parse({
        schemaVersion: 1,
        contractId: request.contractId,
        workflowRunId: request.workflowRunId,
        workflowId: request.workflowId,
        roomId: request.roomId,
        workflowBinding: request.workflowBinding,
        participants: request.participants,
        status: 'draft',
        draftRefId: request.draftRefId,
        initialDraftRefId: request.draftRefId,
        reworkRefIds: [],
        reworkCount: 0,
        maxRework: request.maxRework,
        createdAt: request.createdAt,
        updatedAt: request.createdAt
      })
      this.insert(contract)
      return { replayed: false, contract }
    })
  }

  get(contractId: string): WorkflowReviewContract | null {
    return this.find(contractId)
  }

  list(): WorkflowReviewContract[] {
    const rows = this.db
      .prepare(
        'SELECT contract_id, contract_json FROM workflow_review_contracts ORDER BY updated_at DESC, contract_id'
      )
      .all()
    return rows.map((row) =>
      WorkflowReviewContractSchema.parse(JSON.parse(ContractRowSchema.parse(row).contract_json))
    )
  }

  submitForReview(input: unknown): { replayed: boolean; contract: WorkflowReviewContract } {
    return this.transition(input, 'submit_for_review', 'draft', 'executor', (current, request) => ({
      ...current,
      status: 'in_review',
      updatedAt: request.transitionedAt
    }))
  }

  requestRework(input: unknown): { replayed: boolean; contract: WorkflowReviewContract } {
    return this.transition(input, 'request_rework', 'in_review', 'reviewer', (current, request) => {
      const refId = requireRef(request)
      if (current.reworkCount >= current.maxRework) {
        throw new Error('workflow_review_rework_limit_exceeded')
      }
      return {
        ...current,
        status: 'rework_requested',
        reworkRefIds: [...current.reworkRefIds, refId],
        reworkCount: current.reworkCount + 1,
        updatedAt: request.transitionedAt
      }
    })
  }

  resubmitForReview(input: unknown): { replayed: boolean; contract: WorkflowReviewContract } {
    return this.transition(
      input,
      'resubmit_for_review',
      'rework_requested',
      'executor',
      (current, request) => ({
        ...current,
        status: 'in_review',
        draftRefId: requireRef(request),
        updatedAt: request.transitionedAt
      })
    )
  }

  accept(input: unknown): { replayed: boolean; contract: WorkflowReviewContract } {
    return this.transition(input, 'accept', 'in_review', 'reviewer', (current, request) => ({
      ...current,
      status: 'accepted',
      reviewRefId: requireRef(request),
      acceptedDraftRefId: current.draftRefId,
      updatedAt: request.transitionedAt
    }))
  }

  deliver(input: unknown): { replayed: boolean; contract: WorkflowReviewContract } {
    return this.transition(input, 'deliver', 'accepted', 'coordinator', (current, request) => ({
      ...current,
      status: 'delivered',
      deliveryRefId: requireRef(request),
      updatedAt: request.transitionedAt
    }))
  }

  private transition(
    input: unknown,
    operation: string,
    expectedStatus: WorkflowReviewContract['status'],
    expectedRole: keyof WorkflowReviewContract['participants'],
    update: (
      current: WorkflowReviewContract,
      request: WorkflowReviewContractTransitionRequest
    ) => WorkflowReviewContract
  ): { replayed: boolean; contract: WorkflowReviewContract } {
    const request = WorkflowReviewContractTransitionRequestSchema.parse(input)
    const draftConditionOperation = new Set(['request_rework', 'resubmit_for_review', 'accept'])
    if (!draftConditionOperation.has(operation) && request.expectedDraftRefId !== undefined) {
      throw new Error('workflow_review_unexpected_draft_condition')
    }
    if (draftConditionOperation.has(operation) && request.expectedDraftRefId === undefined) {
      throw new Error('workflow_review_draft_condition_required')
    }
    return withImmediateTransaction(this.db, () => {
      const replay = this.getTransitionReplay(request.contractId, request.idempotencyKey)
      if (replay) {
        if (
          replay.operation !== operation ||
          replay.actorId !== request.actorId ||
          replay.refId !== (request.refId ?? null)
        ) {
          throw new Error('workflow_review_transition_idempotency_conflict')
        }
        const contract = WorkflowReviewContractSchema.parse(JSON.parse(replay.contract_json))
        // Legacy reviewer snapshots retain their input draft; resubmit snapshots do not.
        const expectedDraftRefId =
          replay.expectedDraftRefId ?? (expectedRole === 'reviewer' ? contract.draftRefId : null)
        if (
          draftConditionOperation.has(operation) &&
          request.expectedDraftRefId !== expectedDraftRefId
        ) {
          throw new Error('workflow_review_transition_idempotency_conflict')
        }
        return { replayed: true, contract }
      }
      const current = this.require(request.contractId)
      if (current.status !== expectedStatus) {
        throw new Error('workflow_review_contract_transition_conflict')
      }
      if (current.participants[expectedRole].actorId !== request.actorId) {
        throw new Error('workflow_review_role_actor_mismatch')
      }
      if (
        draftConditionOperation.has(operation) &&
        request.expectedDraftRefId !== current.draftRefId
      ) {
        throw new Error('workflow_review_draft_mismatch')
      }
      if (operation === 'resubmit_for_review') {
        const refId = requireRef(request)
        const history = this.db
          .prepare(
            'SELECT contract_json FROM workflow_review_transition_keys WHERE contract_id = ?'
          )
          .all(request.contractId)
        if (
          refId === current.draftRefId ||
          refId === current.initialDraftRefId ||
          history.some(
            (row) =>
              WorkflowReviewContractSchema.parse(
                JSON.parse(z.object({ contract_json: z.string() }).parse(row).contract_json)
              ).draftRefId === refId
          )
        ) {
          throw new Error('workflow_review_draft_ref_reused')
        }
      }
      if (operation === 'deliver' && current.acceptedDraftRefId !== current.draftRefId) {
        throw new Error('workflow_review_accepted_draft_missing')
      }
      const next = WorkflowReviewContractSchema.parse(update(current, request))
      this.update(next)
      this.recordTransition(request, operation, next)
      return { replayed: false, contract: next }
    })
  }

  private find(contractId: string): WorkflowReviewContract | null {
    const row = this.db
      .prepare(
        'SELECT contract_id, contract_json FROM workflow_review_contracts WHERE contract_id = ?'
      )
      .get(contractId)
    const parsed = row ? ContractRowSchema.parse(row) : null
    return parsed ? WorkflowReviewContractSchema.parse(JSON.parse(parsed.contract_json)) : null
  }

  private require(contractId: string): WorkflowReviewContract {
    const contract = this.find(contractId)
    if (!contract) {
      throw new Error('workflow_review_contract_not_found')
    }
    return contract
  }

  private insert(contract: WorkflowReviewContract): void {
    this.db
      .prepare(
        'INSERT INTO workflow_review_contracts (contract_id, workflow_run_id, status, contract_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
      )
      .run(
        contract.contractId,
        contract.workflowRunId,
        contract.status,
        JSON.stringify(contract),
        contract.createdAt,
        contract.updatedAt
      )
  }

  private update(contract: WorkflowReviewContract): void {
    this.db
      .prepare(
        'UPDATE workflow_review_contracts SET status = ?, contract_json = ?, updated_at = ? WHERE contract_id = ?'
      )
      .run(contract.status, JSON.stringify(contract), contract.updatedAt, contract.contractId)
  }

  private getTransitionReplay(
    contractId: string,
    idempotencyKey: string
  ): {
    operation: string
    actorId: string
    refId: string | null
    expectedDraftRefId: string | null
    contract_json: string
  } | null {
    const row = this.db
      .prepare(
        'SELECT operation, actor_id AS actorId, ref_id AS refId, expected_draft_ref_id AS expectedDraftRefId, contract_json FROM workflow_review_transition_keys WHERE contract_id = ? AND idempotency_key = ?'
      )
      .get(contractId, idempotencyKey)
    return row ? TransitionReplayRowSchema.parse(row) : null
  }

  private recordTransition(
    request: WorkflowReviewContractTransitionRequest,
    operation: string,
    contract: WorkflowReviewContract
  ): void {
    this.db
      .prepare(
        'INSERT INTO workflow_review_transition_keys (contract_id, idempotency_key, operation, actor_id, ref_id, expected_draft_ref_id, contract_json) VALUES (?, ?, ?, ?, ?, ?, ?)'
      )
      .run(
        request.contractId,
        request.idempotencyKey,
        operation,
        request.actorId,
        request.refId ?? null,
        request.expectedDraftRefId ?? null,
        JSON.stringify(contract)
      )
  }
}

function requireRef(request: WorkflowReviewContractTransitionRequest): string {
  if (!request.refId) {
    throw new Error('workflow_review_ref_required')
  }
  return request.refId
}
