import { isDeepStrictEqual } from 'node:util'
import type { WorkflowReviewContract } from '../../shared/agent-studio/workflow-review-contract'
import type { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import type { WorkflowReviewExecutionReader } from './workflow-review-execution-reader'
import { readWorkflowReviewVerdictEvidence } from './workflow-review-verdict-evidence'
import { buildWorkflowReviewNativePromotion } from './workflow-review-native-promotion'

export type WorkflowReviewDeliveryCertification =
  | { certified: true; deliveryRefId: string }
  | { certified: false; reason: string }

type ReviewAuthority = WorkflowReviewExecutionReader

/** A stable reference identifies an accepted version; it does not attest delivery. */
export function workflowReviewDeliveryRefId(contractId: string): string {
  return `workflow-delivery:${contractId}`
}

/** Read-only: dispatched intent and promotion persistence alone cannot authenticate a turn. */
export function certifyWorkflowReviewDelivery(input: {
  contract: WorkflowReviewContract
  kernel: CollaborationKernelRepository
  authority?: ReviewAuthority
}): WorkflowReviewDeliveryCertification {
  const { contract, kernel, authority } = input
  const refuse = (reason: string): WorkflowReviewDeliveryCertification => ({
    certified: false,
    reason
  })
  if (contract.status !== 'accepted') {
    return refuse('workflow_review_delivery_not_accepted')
  }
  if (!contract.acceptedDraftRefId || contract.acceptedDraftRefId !== contract.draftRefId) {
    return refuse('workflow_review_delivery_draft_unbound')
  }
  const intents = kernel
    .listWorkflowReviewIntents()
    .filter((intent) => intent.contractId === contract.contractId)
    .sort((left, right) => left.round - right.round)
  if (intents.length === 0 || intents.length > contract.maxRework + 1) {
    return refuse('workflow_review_delivery_intent_sequence_incomplete')
  }
  for (const [index, intent] of intents.entries()) {
    if (intent.round !== index) {
      return refuse('workflow_review_delivery_intent_sequence_incomplete')
    }
    if (intent.status !== 'dispatched') {
      return refuse('workflow_review_delivery_turn_unauthenticated')
    }
    if (
      intent.executorAgentId === intent.reviewerAgentId ||
      intent.executorAgentId !== intents[0]!.executorAgentId ||
      intent.reviewerAgentId !== intents[0]!.reviewerAgentId
    ) {
      return refuse('workflow_review_delivery_roles_not_distinct')
    }
  }
  // Rework runs replace the current run; acceptance also clears reworkCount/history.
  if (intents.at(-1)!.workflowRunId !== contract.workflowRunId) {
    return refuse('workflow_review_delivery_run_unbound')
  }
  if (!contract.reviewRefId) {
    return refuse('workflow_review_delivery_review_unbound')
  }
  if (!authority) {
    return refuse('workflow_review_delivery_native_evidence_unavailable')
  }

  const reworkRefs: string[] = []
  let previous: WorkflowReviewContract | null = null
  try {
    for (const [index, intent] of intents.entries()) {
      const snapshot = kernel.getWorkflowReviewNativePromotion(intent.intentId)
      if (!snapshot) {
        return refuse('workflow_review_delivery_promotion_missing')
      }
      const evidence = readWorkflowReviewVerdictEvidence({
        intentId: intent.intentId,
        kernel,
        authority
      })
      const promotion = buildWorkflowReviewNativePromotion({
        intentId: intent.intentId,
        evidence,
        kernel,
        authority
      })
      const accepting = index === intents.length - 1
      if (
        promotion.decision !== (accepting ? 'accept' : 'rework') ||
        snapshot.status !== (accepting ? 'accepted' : 'rework_requested') ||
        snapshot.workflowRunId !== promotion.workflowRunId ||
        snapshot.workflowId !== contract.workflowId ||
        snapshot.roomId !== contract.roomId ||
        snapshot.maxRework !== contract.maxRework ||
        snapshot.initialDraftRefId !== contract.initialDraftRefId ||
        snapshot.draftRefId !== promotion.draftRefId ||
        snapshot.reviewRefId !== promotion.reviewRefId ||
        !isDeepStrictEqual(snapshot.workflowBinding, promotion.workflowBinding) ||
        !isDeepStrictEqual(snapshot.participants, promotion.participants)
      ) {
        return refuse('workflow_review_delivery_promotion_mismatch')
      }
      if (previous) {
        const roundInput = kernel.getWorkflowReviewRoundInput(promotion.workflowRunId)
        if (
          roundInput?.round !== intent.round ||
          roundInput.previousDraftRefId !== previous.draftRefId ||
          roundInput.reviewRefId !== previous.reviewRefId
        ) {
          return refuse('workflow_review_delivery_predecessor_mismatch')
        }
      }
      if (!accepting) {
        reworkRefs.push(promotion.reviewRefId)
      }
      if (
        snapshot.reworkCount !== (accepting ? 0 : reworkRefs.length) ||
        !isDeepStrictEqual(snapshot.reworkRefIds, accepting ? [] : reworkRefs)
      ) {
        return refuse('workflow_review_delivery_promotion_mismatch')
      }
      previous = snapshot
    }
  } catch {
    return refuse('workflow_review_delivery_native_evidence_invalid')
  }
  if (!isDeepStrictEqual(previous, contract)) {
    return refuse('workflow_review_delivery_accepted_contract_mismatch')
  }
  return { certified: true, deliveryRefId: workflowReviewDeliveryRefId(contract.contractId) }
}

export function assertWorkflowReviewDeliveryCertification(
  certification: WorkflowReviewDeliveryCertification
): asserts certification is { certified: true; deliveryRefId: string } {
  if (!certification.certified) {
    throw new Error(certification.reason)
  }
}
