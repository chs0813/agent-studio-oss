import type { RoomWorkflowReviewDeliveryHandler } from '../room-v2/room-v2-workflow-review-delivery-tool'
import type { WorkflowReviewIntentDispatcher } from './workflow-review-intent-dispatcher'

/** Only the authenticated Room tool supplies the coordinator identity to this main-owned writer. */
export function reviewDeliveryHandler(
  dispatcher: WorkflowReviewIntentDispatcher
): RoomWorkflowReviewDeliveryHandler {
  return ({ request, authorization }) => {
    const { replayed, contract } = dispatcher.deliver({
      contractId: request.contractId,
      actorId: `studio:managed-agent:${authorization.agentId}`,
      idempotencyKey: request.idempotencyKey,
      transitionedAt: new Date().toISOString()
    })
    if (!contract.deliveryRefId) {
      throw new Error('workflow_review_delivery_ref_missing')
    }
    return { deliveryRefId: contract.deliveryRefId, replayed }
  }
}
