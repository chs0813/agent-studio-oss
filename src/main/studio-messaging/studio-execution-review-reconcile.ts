import type { RoomV2Event } from '../../shared/room-v2-types'
import type { StudioExecutionReviewReference } from '../../shared/studio-execution-review'
import type { StudioExecutionReviews } from './studio-execution-reviews'
import { approvalRequestForAttention, executionReviewRequestId } from './studio-approval-attention'
import { studioApprovalDecisionId } from './studio-approval-decisions'

/** Project and resume original requests without owning another queue or inspection clock. */
export function reconcileRoomExecutionReviews(
  deps: ConstructorParameters<typeof StudioExecutionReviews>[0],
  handlers: {
    consider: (reference: StudioExecutionReviewReference) => void
    apply: (request: RoomV2Event, decision: RoomV2Event) => void
  }
) {
  for (const room of deps.repository.listRooms().filter((room) => room.status === 'active')) {
    for (const item of [
      ...deps.repository.listAttentionItems(room.id, 'open'),
      ...deps.repository.listRoomApprovalRecovery(room.id, 'closed_recovery')
    ]) {
      const recoveryRequest = approvalRequestForAttention(deps.repository, item)
      const reference = recoveryRequest?.recoveryReference
      if (reference && item.source.kind === 'event' && item.source.id === recoveryRequest.id) {
        const original =
          reference.kind === 'room_native'
            ? deps.repository.getDeliveryById(
                deps.repository.getAttentionItem(reference.roomId, reference.attentionId)?.source
                  .id ?? ''
              )
            : null
        const settled =
          original?.status === 'completed' ||
          original?.recoveryResolution?.released ||
          (reference.kind === 'native_queue' && deps.privateSource?.settled(reference))
        if (settled && item.status === 'open') {
          deps.approvals.closeRecoveryRequest(
            recoveryRequest,
            '原负责方已结算原执行，关闭恢复提醒；未重发原消息。'
          )
        }
        const decision = deps.repository.getEventById(room.id, studioApprovalDecisionId(item.id))
        if (
          decision &&
          !deps.repository.getEventById(room.id, `${recoveryRequest.id}:recovery-result`)
        ) {
          handlers.apply(recoveryRequest, decision)
        }
      }
      if (
        recoveryRequest?.attentionReview &&
        item.source.kind === 'event' &&
        item.source.id === recoveryRequest.id
      ) {
        if (
          deps.repository.getAttentionItem(room.id, recoveryRequest.attentionReview.attentionId)
            ?.status === 'resolved' &&
          item.status === 'open'
        ) {
          deps.approvals.closeRecoveryRequest(
            recoveryRequest,
            '原负责方已处理原事项，关闭重复提醒；没有重做原操作。'
          )
        }

        const decision = deps.repository.getEventById(room.id, studioApprovalDecisionId(item.id))
        if (
          decision &&
          !deps.repository.getEventById(room.id, `${recoveryRequest.id}:attention-result`)
        ) {
          handlers.apply(recoveryRequest, decision)
        }
      }
      if (item.category !== 'human_required') {
        continue
      }
      const request = approvalRequestForAttention(deps.repository, item)
      if (
        request?.executionReviewAction?.kind === 'native_queue' &&
        deps.privateSource?.settled(request.executionReviewAction)
      ) {
        deps.repository.putAttentionItem({
          ...item,
          status: 'resolved',
          updatedAt: new Date().toISOString()
        })
      } else if (item.source.kind === 'delivery') {
        try {
          handlers.consider(deps.owner.nativeRecoveryReference(room.id, item.id))
        } catch {
          /* The original owner retains the item until its next inspection tick. */
        }
      }
      if (
        item.source.kind === 'event' &&
        !item.recoveryRequestId &&
        !request?.executionReviewAction
      ) {
        deps.approvals.requestAttentionRecovery(room.id, item.id)
      }
    }
    for (const kind of ['recovery', 'attention_recovery'] as const) {
      for (const item of deps.repository.listRoomApprovalRecovery(room.id, kind)) {
        const request = approvalRequestForAttention(deps.repository, item)
        const decision = deps.repository.getEventById(room.id, studioApprovalDecisionId(item.id))
        if (request && decision) {
          handlers.apply(request, decision)
        }
      }
    }
    for (const item of deps.repository.listRoomExecutionReviewRecovery(room.id)) {
      const request = deps.repository.getEventById(room.id, executionReviewRequestId(item.id))
      const decision = deps.repository.getEventById(room.id, studioApprovalDecisionId(item.id))
      if (request?.executionReviewAction && decision) {
        handlers.apply(request, decision)
      }
    }
  }
}
