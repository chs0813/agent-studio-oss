import { studioApprovalAddressedBody } from '../studio-messaging/studio-approval-request-body'
import type { StudioPendingActionCandidate } from '../../shared/studio-pending-actions'
import type { RoomV2Repository } from '../room-v2/room-v2-repository'
import { currentRoomEventDeliveries } from '../room-v2/room-v2-current-deliveries'
import { isMentionGrantRequest } from '../room-v2/room-v2-mention-grant-requests'
import { isStudioApproval } from '../studio-messaging/studio-approval-queue'
import {
  approvalRequestForAttention,
  studioAttentionApprovalKind
} from '../studio-messaging/studio-approval-attention'
import { studioApprovalDecisionId } from '../studio-messaging/studio-approval-decisions'
import { roomDecisionMemos } from '../../shared/room-decision-memos'
import type { RoomV2Event } from '../../shared/room-v2-types'

type Repository = Pick<
  RoomV2Repository,
  | 'listRooms'
  | 'listAttentionItems'
  | 'getEventById'
  | 'getDeliveryById'
  | 'listDeliveries'
  | 'listPendingDecisionMemoEvents'
  | 'latestApprovalRoute'
>

export function readPendingRoomActions(
  repository: Repository,
  describeAgent: (id: string) => string | null,
  automaticQuota: (agentId: string) => boolean
): StudioPendingActionCandidate[] {
  const pending: StudioPendingActionCandidate[] = []
  const rooms = repository.listRooms()
  const routedMemos = new Set<string>()
  const currentApproval = (request: RoomV2Event | null) =>
    request
      ? (repository.latestApprovalRoute(request)?.approvalRecord ?? request.approvalRecord)
      : undefined
  for (const room of rooms) {
    const openItems = repository.listAttentionItems(room.id, 'open')
    for (const item of openItems) {
      // The recovery approval card stands in for the original only while it is open; once it is
      // decided, an original that is still open goes back to the operator instead of vanishing.
      const recoveryCardOpen =
        !!item.recoveryRequestId &&
        openItems.some(
          (card) =>
            card.status === 'open' &&
            card.source.kind === 'event' &&
            card.source.id === item.recoveryRequestId
        )
      if (item.status !== 'open' || recoveryCardOpen) {
        continue
      }
      const delivery =
        item.source.kind === 'delivery' ? repository.getDeliveryById(item.source.id) : null
      if (
        delivery &&
        (!['failed', 'held', 'unknown'].includes(delivery.status) ||
          !currentRoomEventDeliveries(repository.listDeliveries(delivery.eventId)).some(
            (latest) => latest.id === delivery.id
          ) ||
          (delivery.reason === 'quota_exhausted' && automaticQuota(delivery.agentId)))
      ) {
        continue
      }
      if (delivery?.recoveryResolution?.decision === 'superseded') {
        continue
      }
      // A failed or held delivery is a system fault, not a decision: the Room retries it and the
      // department that owns the tooling handles what stays broken. Only a quota pause the
      // operator must decide on (automatic recovery is off) is theirs.
      if (
        (item.category === 'delivery_failed' || item.category === 'held') &&
        delivery?.reason !== 'quota_exhausted'
      ) {
        continue
      }
      const eventId =
        delivery?.eventId ?? (item.source.kind === 'event' ? item.source.id : undefined)
      const event = eventId ? repository.getEventById(room.id, eventId) : null
      const requester = delivery?.agentId ?? (event?.actor.kind === 'agent' ? event.actor.id : null)
      // A decided recovery card no longer routes the original; the operator owns what is left.
      const reviewRequest =
        item.category === 'human_required' && !item.recoveryRequestId
          ? approvalRequestForAttention(repository, item)
          : null
      const pendingReview =
        reviewRequest?.executionReviewAction &&
        !repository.getEventById(room.id, studioApprovalDecisionId(item.id))
          ? reviewRequest
          : null
      const nativeReview =
        reviewRequest?.executionReviewAction?.kind === 'native_queue'
          ? reviewRequest.executionReviewAction
          : null
      const approvalRequest = reviewRequest ?? (isStudioApproval(item.id) ? event : null)
      if (approvalRequest?.decisionMemoAction) {
        routedMemos.add(`${room.id}:${approvalRequest.decisionMemoAction.replyId}`)
      }
      const record = currentApproval(approvalRequest)
      if (record && record.route.mode !== 'operator') {
        continue
      }
      const action =
        pendingReview ||
        (event && item.category === 'approval_required' && isStudioApproval(item.id))
          ? 'studio_approval'
          : event && isMentionGrantRequest(item)
            ? 'mention_grant'
            : 'inspect'
      pending.push({
        id: item.id,
        priority:
          item.category === 'approval_required' && action === 'inspect' ? 'approval' : 'blocking',
        actor: (requester && describeAgent(requester)) || 'Studio',
        location: room.title,
        summary: studioApprovalAddressedBody(
          (pendingReview ?? event)?.body ?? '',
          record,
          describeAgent
        )
          .replace(/\s+/gu, ' ')
          .trim()
          .slice(0, 240),
        approvalKind:
          delivery?.reason === 'quota_exhausted'
            ? 'quota_recovery'
            : studioAttentionApprovalKind(reviewRequest ?? event),
        createdAt: item.createdAt,
        target:
          nativeReview && !pendingReview
            ? { kind: 'session', binding: nativeReview.binding }
            : {
                kind: 'room_attention',
                roomId: room.id,
                attentionId: item.id,
                ...(eventId ? { eventId } : {}),
                action,
                category: item.category,
                ...(nativeReview ? { binding: nativeReview.binding } : {})
              }
      })
    }
  }
  const memoEvents = repository.listPendingDecisionMemoEvents()
  const memos = roomDecisionMemos(memoEvents)
  for (const event of memoEvents) {
    const view = memos.get(event.id)
    const request = memoEvents.find((entry) => entry.id === event.causationId)
    if (
      !view ||
      view.approved ||
      !request ||
      event.actor.kind !== 'agent' ||
      routedMemos.has(`${event.roomId}:${event.id}`)
    ) {
      continue
    }
    pending.push({
      id: `memo:${event.id}`,
      priority: 'approval',
      actor: describeAgent(event.actor.id) || 'Studio',
      location: rooms.find((room) => room.id === event.roomId)?.title ?? '',
      summary: view.memo.conclusion.slice(0, 240),
      approvalKind: 'decision_memo',
      createdAt: event.createdAt,
      target: {
        kind: 'decision_memo',
        roomId: event.roomId,
        eventId: event.id,
        sequence: event.sequence,
        requestSequence: request.sequence
      }
    })
  }
  return pending
}
