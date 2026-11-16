import type { RoomV2Event } from '../../shared/room-v2-types'
import { parseDecisionMemo } from '../../shared/studio-decision-memo'
import type { RoomV2Repository } from './room-v2-repository'
import type { StudioApprovalQueue } from '../studio-messaging/studio-approval-queue'
import { registerDecisionMemoApprovals, type StudioMemoTicketOwner } from './room-v2-memo-approval'
import { studioDiagnosticErrorCode } from '../observability/studio-diagnostic-fields'

/** Compatibility entry: reports request WP16 approval; only its domain owner executes them. */
export function watchDecisionMemos(
  repository: RoomV2Repository,
  tickets: () => StudioMemoTicketOwner | null,
  approvals: StudioApprovalQueue
): () => void {
  const closeOwner = registerDecisionMemoApprovals(repository, tickets, approvals)
  const request = (event: RoomV2Event) => {
    if (
      event.type !== 'message' ||
      event.actor.kind !== 'agent' ||
      !event.causationId ||
      !parseDecisionMemo(event.body)
    ) {
      return
    }
    const summary = repository.getEventById(event.roomId, event.causationId)
    if (
      summary?.sourceRef?.kind !== 'discussion_summary' ||
      !summary.targetAgentIds?.includes(event.actor.id)
    ) {
      return
    }
    try {
      const stored = repository.getEventById(event.roomId, event.id)
      if (stored) {
        approvals.requestDecisionMemo(stored)
      }
    } catch (cause) {
      console.warn(
        studioDiagnosticErrorCode(cause, 'studio_decision_memo_approval_requires_review')
      )
    }
  }
  const unsubscribe = repository.subscribeRoomEvents(null, request)
  for (const event of repository.listPendingDecisionMemoEvents()) {
    request(event)
  }
  return () => {
    unsubscribe()
    closeOwner()
  }
}
