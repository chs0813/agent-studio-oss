import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import {
  WorkflowReviewRoundNumberSchema,
  WorkflowReviewRoundReservationRequestSchema,
  type WorkflowReviewRoundReservation
} from '../../shared/agent-studio/workflow-review-round'
import {
  WorkflowReviewContractSchema,
  type WorkflowReviewContract
} from '../../shared/agent-studio/workflow-review-contract'
import type { CollaborationDatabase } from './collaboration-kernel-database'
import { withImmediateTransaction } from './collaboration-transaction'

const rowSchema = z.object({ reservation_json: z.string() })

/** Reservations bind intent only; the owner must authenticate every call, including replay. */
export class WorkflowReviewRoundStore {
  constructor(private readonly db: CollaborationDatabase) {}

  reserve(input: unknown): { replayed: boolean; record: WorkflowReviewRoundReservation } {
    const { expectedDraftRefId, ...required } =
      WorkflowReviewRoundReservationRequestSchema.parse(input)
    // JSON persistence omits undefined optional fields; replay compares that same representation.
    const request =
      expectedDraftRefId === undefined ? required : { ...required, expectedDraftRefId }
    return withImmediateTransaction(this.db, () => {
      const row = this.db
        .prepare('SELECT contract_json FROM workflow_review_contracts WHERE contract_id = ?')
        .get(request.contractId)
      if (!row) {
        throw new Error('workflow_review_contract_not_found')
      }
      const contract = WorkflowReviewContractSchema.parse(
        JSON.parse(z.object({ contract_json: z.string() }).parse(row).contract_json)
      )
      this.assertCoordinator(contract, request)
      const replay = this.db
        .prepare(
          'SELECT reservation_json FROM workflow_review_rounds WHERE contract_id = ? AND idempotency_key = ?'
        )
        .get(request.contractId, request.idempotencyKey)
      if (replay) {
        const record = this.parse(replay)
        if (!isDeepStrictEqual(record, request)) {
          throw new Error('workflow_review_round_idempotency_conflict')
        }
        return { replayed: true, record }
      }
      if (this.get(request.contractId, request.round)) {
        throw new Error('workflow_review_round_conflict')
      }
      if (
        this.db
          .prepare('SELECT 1 FROM workflow_review_rounds WHERE workflow_run_id = ?')
          .get(request.workflowRunId)
      ) {
        throw new Error('workflow_review_round_run_conflict')
      }
      this.assertRound(contract, request)
      this.db
        .prepare(
          'INSERT INTO workflow_review_rounds (contract_id, round, workflow_run_id, idempotency_key, reservation_json, created_at) VALUES (?, ?, ?, ?, ?, ?)'
        )
        .run(
          request.contractId,
          request.round,
          request.workflowRunId,
          request.idempotencyKey,
          JSON.stringify(request),
          request.createdAt
        )
      return { replayed: false, record: request }
    })
  }

  get(contractId: string, round: number): WorkflowReviewRoundReservation | null {
    WorkflowReviewRoundNumberSchema.parse(round)
    const row = this.db
      .prepare(
        'SELECT reservation_json FROM workflow_review_rounds WHERE contract_id = ? AND round = ?'
      )
      .get(contractId, round)
    return row ? this.parse(row) : null
  }

  list(contractId: string): WorkflowReviewRoundReservation[] {
    return this.db
      .prepare(
        'SELECT reservation_json FROM workflow_review_rounds WHERE contract_id = ? ORDER BY round'
      )
      .all(contractId)
      .map((row) => this.parse(row))
  }

  private parse(row: unknown): WorkflowReviewRoundReservation {
    return WorkflowReviewRoundReservationRequestSchema.parse(
      JSON.parse(rowSchema.parse(row).reservation_json)
    )
  }

  private assertCoordinator(
    contract: WorkflowReviewContract,
    request: WorkflowReviewRoundReservation
  ): void {
    const frozen = contract.participants.coordinator
    const evidence = request.coordinator
    const { agentId, membershipEpoch, capabilityEpoch, claimId, ownerRef } = evidence
    if (
      frozen.actorId !== ['studio:managed-agent', agentId].join(':') ||
      frozen.systemId !== evidence.provider ||
      frozen.sessionId !== evidence.sessionId ||
      (contract.roomId !== undefined && contract.roomId !== evidence.roomId) ||
      (frozen.roomBinding !== undefined &&
        !isDeepStrictEqual(frozen.roomBinding, {
          agentId,
          membershipEpoch,
          capabilityEpoch,
          claimId,
          ownerRef
        }))
    ) {
      throw new Error('workflow_review_round_coordinator_mismatch')
    }
  }

  private assertRound(
    contract: WorkflowReviewContract,
    request: WorkflowReviewRoundReservation
  ): void {
    if (request.definition.workflowId !== contract.workflowId) {
      throw new Error('workflow_review_round_definition_mismatch')
    }
    if (request.round > contract.maxRework || request.round !== contract.reworkCount) {
      throw new Error('workflow_review_round_limit_or_sequence')
    }
    if (request.round === 0) {
      if (contract.status !== 'draft' || request.workflowRunId !== contract.workflowRunId) {
        throw new Error('workflow_review_round_initial_state_mismatch')
      }
      const binding = contract.workflowBinding
      if (
        binding &&
        (request.correlationId !== binding.correlationId ||
          request.definition.definitionVersion !== binding.definitionVersion ||
          request.definition.executionPlanHash !== binding.executionPlanHash)
      ) {
        throw new Error('workflow_review_round_definition_mismatch')
      }
    } else if (
      contract.status !== 'rework_requested' ||
      request.expectedDraftRefId !== contract.draftRefId ||
      !this.get(request.contractId, request.round - 1)
    ) {
      throw new Error('workflow_review_round_rework_state_mismatch')
    }
  }
}
