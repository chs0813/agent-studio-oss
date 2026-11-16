import type { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import type { WorkflowReviewExecutionReader } from './workflow-review-execution-reader'
import { certifyWorkflowReviewDelivery } from './workflow-review-delivery-certification'

type DeliveryWriterDeps = {
  kernel: CollaborationKernelRepository
  authority: WorkflowReviewExecutionReader
}

/**
 * Main-only delivery of an authenticated, accepted three-role contract into its Room. The
 * coordinator identity is already verified by the Room tool bridge; this re-certifies the native
 * promotion evidence and the accepted contract immediately before the durable delivery write, and
 * the store owns idempotency (same key replays, a different value is refused).
 */
export function writeWorkflowReviewDelivery(
  deps: DeliveryWriterDeps,
  input: {
    contractId: string
    actorId: string
    idempotencyKey: string
    transitionedAt: string
    expectedDraftRefId?: string
  }
) {
  const contract = deps.kernel.getWorkflowReviewContract(input.contractId)
  if (!contract) {
    throw new Error('workflow_review_contract_not_found')
  }
  // A replay of an already-delivered contract is not a second delivery: the store owns that
  // judgement by idempotency key, so it is handed the write untouched. Re-certifying here would
  // wrongly refuse the replay, because the certification reader only authenticates a contract
  // that is still 'accepted'.
  if (contract.status === 'delivered') {
    return deps.kernel.deliverWorkflowReview({
      contractId: input.contractId,
      actorId: input.actorId,
      refId: contract.deliveryRefId,
      idempotencyKey: input.idempotencyKey,
      transitionedAt: input.transitionedAt
    })
  }
  const certification = certifyWorkflowReviewDelivery({
    contract,
    kernel: deps.kernel,
    authority: deps.authority
  })
  if (!certification.certified) {
    throw new Error(certification.reason)
  }
  // Re-read the contract after certification: a concurrent transition must not be delivered by
  // evidence gathered before it lost the 'accepted' state.
  const reread = deps.kernel.getWorkflowReviewContract(input.contractId)
  if (!reread || reread.status !== 'accepted' || reread.updatedAt !== contract.updatedAt) {
    throw new Error('workflow_review_delivery_contract_changed')
  }
  return deps.kernel.deliverWorkflowReview({
    contractId: input.contractId,
    actorId: input.actorId,
    refId: certification.deliveryRefId,
    idempotencyKey: input.idempotencyKey,
    transitionedAt: input.transitionedAt
  })
}
