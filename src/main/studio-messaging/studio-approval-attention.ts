import { createHash } from 'node:crypto'
import { STUDIO_APPROVAL_ATTENTION_PREFIX } from '../../shared/studio-approval'
import type { RoomV2AttentionItem, RoomV2Event } from '../../shared/room-v2-types'
import type { StudioApprovalKind } from '../../shared/studio-approval-policy'
import type { RoomV2Repository } from '../room-v2/room-v2-repository'

export const studioApprovalHash = (value: string) =>
  createHash('sha256').update(value).digest('hex').slice(0, 32)
export function isStudioApproval(attentionId: string): boolean {
  return attentionId.startsWith(STUDIO_APPROVAL_ATTENTION_PREFIX)
}
export const studioApprovalDecisionId = (attentionId: string) =>
  `room-approval-decision-${createHash('sha256').update(attentionId).digest('hex').slice(0, 32)}`

/** Classify host-owned references, never a message's wording or a claimed approval mode. */
export function studioAttentionApprovalKind(event: RoomV2Event | null): StudioApprovalKind {
  if (event?.externalWritebackAction) {
    return 'publish'
  }
  if (event?.knowledgeApproval) {
    return 'knowledge'
  }
  if (event?.executionReviewAction) {
    return 'unknown_result'
  }
  if (event?.workflowApprovalAction) {
    return 'workflow'
  }
  if (event?.approvalRecord) {
    return event.approvalRecord.kind
  }
  if (event?.permissionAction) {
    return 'permission'
  }
  if (event?.roomMentionAction) {
    return 'mention_grant'
  }
  if (event?.decisionMemoAction) {
    return 'decision_memo'
  }
  if (event?.ticketApprovalAction) {
    return 'hiring'
  }
  return 'human_required'
}
export const executionReviewRequestId = (attentionId: string) =>
  `room-execution-review-${createHash('sha256').update(attentionId).digest('hex').slice(0, 32)}`
export const nativeQueueReviewAttentionId = (itemId: string) =>
  `${STUDIO_APPROVAL_ATTENTION_PREFIX}${createHash('sha256').update(`native-queue-review:${itemId}`).digest('hex').slice(0, 32)}`

/** A review uses the original attention without replacing its execution source or status. */
export function approvalRequestForAttention(
  repository: Pick<RoomV2Repository, 'getEventById'>,
  item: RoomV2AttentionItem
) {
  if (item.recoveryRequestId) {
    const request = repository.getEventById(item.roomId, item.recoveryRequestId)
    return request?.recoveryReference?.attentionId === item.id ||
      request?.attentionReview?.attentionId === item.id
      ? request
      : null
  }
  if (isStudioApproval(item.id)) {
    return repository.getEventById(item.roomId, item.source.id)
  }
  if (item.category !== 'human_required') {
    return null
  }
  const request = repository.getEventById(item.roomId, executionReviewRequestId(item.id))
  const action = request?.executionReviewAction
  if (!request || !action || action.kind !== 'room_native') {
    return null
  }
  return action.roomId === item.roomId &&
    action.attentionId === item.id &&
    request.correlationId === item.id &&
    request.causationId === action.eventId
    ? request
    : null
}

export const studioApprovalRequestId = (key: string) =>
  `room-approval-request-${createHash('sha256').update(key).digest('hex').slice(0, 32)}`
export const studioApprovalAttentionId = (key: string) =>
  `${STUDIO_APPROVAL_ATTENTION_PREFIX}${createHash('sha256').update(studioApprovalRequestId(key)).digest('hex').slice(0, 32)}`

/** Read only the bound source facts; source payloads do not become permission to repeat them. */
export function attentionHandlingSource(
  deps: { repository: Pick<RoomV2Repository, 'getEventById' | 'getAttentionItem'> },
  request: RoomV2Event
) {
  const reference = request.attentionReview
  const original = reference
    ? deps.repository.getAttentionItem(request.roomId, reference.attentionId)
    : null
  const source =
    original?.source.kind === 'event'
      ? deps.repository.getEventById(request.roomId, original.source.id)
      : null
  if (
    !reference ||
    !original ||
    !source ||
    source.id !== reference.sourceId ||
    createHash('sha256').update(JSON.stringify(source)).digest('hex') !== reference.sourceHash
  ) {
    throw new Error('studio_attention_recovery_source_changed')
  }
  return { original, source }
}

/** Resolves only the decision attention, never a native owner's original recovery source. */
export function reconcileDecidedAttention(
  repository: Pick<
    RoomV2Repository,
    'listRooms' | 'listAttentionItems' | 'getEventById' | 'putAttentionItem'
  >,
  decision: (roomId: string, attentionId: string) => 'approve' | 'decline' | null
) {
  for (const room of repository.listRooms()) {
    for (const item of repository.listAttentionItems(room.id, 'open')) {
      if (
        item.status !== 'open' ||
        !!item.recoveryRequestId ||
        item.category !== 'approval_required' ||
        !isStudioApproval(item.id) ||
        !decision(room.id, item.id)
      ) {
        continue
      }
      const event = repository.getEventById(room.id, studioApprovalDecisionId(item.id))
      if (event) {
        repository.putAttentionItem({
          ...item,
          status: 'resolved',
          updatedAt: event.createdAt
        })
      }
    }
  }
}
