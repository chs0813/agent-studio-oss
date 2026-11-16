import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import {
  WorkflowReviewContractSchema,
  type WorkflowReviewContract
} from '../../shared/agent-studio/workflow-review-contract'
import {
  WorkflowReviewNativePromotionSchema,
  type WorkflowReviewNativePromotion
} from '../../shared/agent-studio/workflow-review-native-promotion'
import type { WorkflowReviewDispatchIntent } from '../../shared/agent-studio/workflow-review-intent'
import type { CollaborationDatabase } from './collaboration-kernel-database'
import { WorkflowReviewIntentStore } from './workflow-review-intent-store'
import { withImmediateTransaction } from './collaboration-transaction'

const replaySchema = z.object({
  operation: z.string(),
  actor_id: z.string(),
  ref_id: z.string().nullable(),
  expected_draft_ref_id: z.string().nullable(),
  contract_json: z.string()
})

/** Persistence only: the main owner must authenticate and verify native evidence first. */
export class WorkflowReviewNativePromotionStore {
  /**
   * How many rework rounds this contract has already accepted. Round 0 always reports 0, so
   * without this a caller could keep asking for rework on the first round forever.
   */
  constructor(private readonly db: CollaborationDatabase) {}

  get(intentId: string): WorkflowReviewContract | null {
    const intent = new WorkflowReviewIntentStore(this.db).get(intentId)
    if (!intent) {
      return null
    }
    const row = this.db
      .prepare(
        'SELECT * FROM workflow_review_transition_keys WHERE contract_id = ? AND idempotency_key = ?'
      )
      .get(intent.contractId, promotionKey(intentId))
    if (!row) {
      return null
    }
    const receipt = replaySchema.parse(row)
    const snapshot = WorkflowReviewContractSchema.parse(JSON.parse(receipt.contract_json))
    if (
      receipt.operation !== 'native_promote' ||
      receipt.actor_id !== snapshot.participants.reviewer.actorId ||
      receipt.ref_id !== snapshot.reviewRefId ||
      receipt.expected_draft_ref_id !== snapshot.draftRefId ||
      snapshot.contractId !== intent.contractId ||
      snapshot.workflowRunId !== intent.workflowRunId
    ) {
      throw new Error('workflow_review_promotion_receipt_invalid')
    }
    return snapshot
  }

  promote(input: unknown): { replayed: boolean; contract: WorkflowReviewContract } {
    const request = WorkflowReviewNativePromotionSchema.parse(input)
    return withImmediateTransaction(this.db, () => {
      const intent = new WorkflowReviewIntentStore(this.db).get(request.intentId)
      const { coordinator, executor, reviewer } = request.participants
      if (
        !intent ||
        intent.status !== 'dispatched' ||
        intent.workflowRunId !== request.workflowRunId ||
        intent.correlationId !== request.workflowBinding.correlationId ||
        intent.definitionVersion !== request.workflowBinding.definitionVersion ||
        intent.executionPlanHash !== request.workflowBinding.executionPlanHash ||
        !isDeepStrictEqual(intent.coordinator, coordinator) ||
        coordinator.nativeBinding ||
        executor.actorId !== `studio:managed-agent:${intent.executorAgentId}` ||
        reviewer.actorId !== `studio:managed-agent:${intent.reviewerAgentId}` ||
        !executor.nativeBinding ||
        !reviewer.nativeBinding ||
        executor.roomBinding ||
        reviewer.roomBinding
      ) {
        throw new Error('workflow_review_promotion_intent_mismatch')
      }
      if (request.decision === 'rework' && intent.maxRework === 0) {
        throw new Error('workflow_review_rework_limit_exceeded')
      }
      const key = promotionKey(request.intentId)
      const stored = this.db
        .prepare(
          'SELECT * FROM workflow_review_transition_keys WHERE contract_id = ? AND idempotency_key = ?'
        )
        .get(intent.contractId, key)
      if (stored) {
        // A retry must be judged against the snapshot this promotion originally wrote, not
        // against whatever the contract looks like now: a later round advances that row, and
        // rebuilding from live state would make an exact retry look like a conflict.
        const replay = replaySchema.parse(stored)
        if (
          replay.operation !== 'native_promote' ||
          replay.actor_id !== reviewer.actorId ||
          replay.ref_id !== request.reviewRefId ||
          replay.expected_draft_ref_id !== request.draftRefId
        ) {
          throw new Error('workflow_review_transition_idempotency_conflict')
        }
        const replayed = WorkflowReviewContractSchema.parse(JSON.parse(replay.contract_json))
        const current = this.currentContract(intent.contractId)
        if (!current) {
          throw new Error('workflow_review_promotion_replay_conflict')
        }
        if (!isDeepStrictEqual(this.rebuild(request, intent, replayed), replayed)) {
          throw new Error('workflow_review_transition_idempotency_conflict')
        }
        return { replayed: true, contract: current }
      }
      const priorContract = this.currentContract(intent.contractId)
      if (request.decision === 'rework' && intent.round !== (priorContract?.reworkCount ?? 0)) {
        throw new Error('workflow_review_rework_sequence_mismatch')
      }
      if (priorContract && priorContract.status !== 'rework_requested') {
        throw new Error('workflow_review_promotion_contract_conflict')
      }
      // A rework round runs as its own native run and takes over the contract, so a different
      // run is expected; reusing the previous round's run would mean a round with no new work.
      if (
        priorContract &&
        priorContract.workflowRunId === request.workflowRunId &&
        intent.round > 0
      ) {
        throw new Error('workflow_review_promotion_run_conflict')
      }
      if (
        request.decision === 'rework' &&
        (priorContract?.reworkRefIds.length ?? 0) !== intent.round
      ) {
        throw new Error('workflow_review_rework_sequence_mismatch')
      }
      // A rework round revises the same contract: the original draft and every prior review stay
      // on the record, and only an accepted outcome resets the rework history.
      const contract = this.rebuild(request, intent, priorContract)
      if (priorContract) {
        this.db
          .prepare(
            'UPDATE workflow_review_contracts SET workflow_run_id = ?, status = ?, contract_json = ?, updated_at = ? WHERE contract_id = ?'
          )
          .run(
            contract.workflowRunId,
            contract.status,
            JSON.stringify(contract),
            contract.updatedAt,
            contract.contractId
          )
      } else {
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
      this.db
        .prepare(
          'INSERT INTO workflow_review_transition_keys (contract_id, idempotency_key, operation, actor_id, ref_id, expected_draft_ref_id, contract_json) VALUES (?, ?, ?, ?, ?, ?, ?)'
        )
        .run(
          contract.contractId,
          key,
          'native_promote',
          reviewer.actorId,
          request.reviewRefId,
          request.draftRefId,
          JSON.stringify(contract)
        )
      return { replayed: false, contract }
    })
  }

  /**
   * Deterministic reconstruction of the contract this promotion must write.
   *
   * Inherited fields (original draft, rework history, creation time) come from `inherited`:
   * the live contract on first write, and the stored replay snapshot on a retry. Reading them
   * from live state instead would make an exact retry of an earlier round look like a conflict
   * once a later round had advanced the row, while still having to catch a tampered retry.
   */
  private rebuild(
    request: WorkflowReviewNativePromotion,
    intent: WorkflowReviewDispatchIntent,
    inherited: WorkflowReviewContract | null
  ): WorkflowReviewContract {
    // On first write `inherited` is the prior contract, so the history is that prefix plus this
    // review. On replay it is this promotion's own snapshot, which already ends in this review,
    // so appending again would both break the length/count invariant and mask a tampered retry.
    const history = inherited?.reworkRefIds ?? []
    const reworkRefIds =
      request.decision === 'accept'
        ? []
        : history.at(-1) === request.reviewRefId
          ? history
          : [...history, request.reviewRefId]
    return WorkflowReviewContractSchema.parse({
      schemaVersion: 1,
      contractId: intent.contractId,
      workflowRunId: request.workflowRunId,
      workflowId: intent.workflowId,
      roomId: intent.roomId,
      workflowBinding: request.workflowBinding,
      participants: request.participants,
      status: request.decision === 'accept' ? 'accepted' : 'rework_requested',
      draftRefId: request.draftRefId,
      initialDraftRefId: inherited?.initialDraftRefId ?? request.draftRefId,
      ...(request.decision === 'accept' ? { acceptedDraftRefId: request.draftRefId } : {}),
      ...(request.decision === 'accept' && request.acceptedArtifact
        ? { acceptedArtifact: request.acceptedArtifact }
        : {}),
      ...(request.decision === 'accept' && request.acceptedArtifactAuthority
        ? { acceptedArtifactAuthority: request.acceptedArtifactAuthority }
        : {}),
      reviewRefId: request.reviewRefId,
      reworkRefIds,
      reworkCount: reworkRefIds.length,
      maxRework: intent.maxRework,
      createdAt: inherited?.createdAt ?? intent.createdAt,
      updatedAt: request.transitionedAt
    })
  }

  private currentContract(contractId: string): WorkflowReviewContract | null {
    const row = this.db
      .prepare('SELECT contract_json FROM workflow_review_contracts WHERE contract_id = ?')
      .get(contractId)
    return row
      ? WorkflowReviewContractSchema.parse(
          JSON.parse(z.object({ contract_json: z.string() }).parse(row).contract_json)
        )
      : null
  }
}

function promotionKey(intentId: string): string {
  const key = `native-promote:${intentId}`
  return key.length <= 240
    ? key
    : `native-promote:${createHash('sha256').update(intentId).digest('hex')}`
}
