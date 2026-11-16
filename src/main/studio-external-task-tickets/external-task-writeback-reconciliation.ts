import type { StudioExternalWritebackAttempt } from '../../shared/studio-external-task-writeback'
import type { RoomV2Event } from '../../shared/room-v2-types'
import type { StudioTicketStore } from '../collaboration-kernel/studio-ticket-store'
import type { StudioApprovalQueue } from '../studio-messaging/studio-approval-queue'
import type { RoomV2Repository } from '../room-v2/room-v2-repository'
import {
  studioApprovalAttentionId,
  studioApprovalDecisionId
} from '../studio-messaging/studio-approval-attention'

/** Recovery reads an already reserved attempt; only an unstarted, durable approval may begin sending. */
export async function reconcileExternalWritebacks(
  deps: {
    store: Pick<StudioTicketStore, 'list'>
    queue: Pick<StudioApprovalQueue, 'decision'>
    repository: Pick<RoomV2Repository, 'getEventById'>
  },
  readback: (attempt: StudioExternalWritebackAttempt) => Promise<void>,
  apply: (
    request: RoomV2Event,
    decision: RoomV2Event,
    outcome: 'approve' | 'decline'
  ) => Promise<void>,
  options: { ticketId?: string; startUnstarted?: boolean } = {}
) {
  for (const ticket of deps.store.list()) {
    if (options.ticketId && ticket.ticketId !== options.ticketId) {
      continue
    }
    for (const attempt of ticket.externalWritebacks ?? []) {
      if (attempt.status === 'sending' || attempt.status === 'unverifiable') {
        await readback(attempt)
      } else if (
        options.startUnstarted &&
        attempt.status === 'pending' &&
        attempt.approvalRequestId
      ) {
        const request = deps.repository.getEventById(
          attempt.action.roomId,
          attempt.approvalRequestId
        )
        if (!request) {
          continue
        }
        const attentionId = studioApprovalAttentionId(attempt.action.attemptId)
        const outcome = deps.queue.decision(attempt.action.roomId, attentionId)
        const decision = deps.repository.getEventById(
          attempt.action.roomId,
          studioApprovalDecisionId(attentionId)
        )
        if (outcome && decision) {
          await apply(request, decision, outcome)
        }
      }
    }
  }
}
