import type { RoomV2Event } from '../../shared/room-v2-types'
import { roomMessageTargetIds } from '../../shared/room-v2-message-targets'
import type { RoomV2Repository } from '../room-v2/room-v2-repository'
import { approvalRequestForAttention, studioApprovalDecisionId } from './studio-approval-attention'

/** A WP16 decision is a host receipt, not a new cross-Agent collaboration request. */
export function isStudioApprovalReceipt(repository: RoomV2Repository, event: RoomV2Event): boolean {
  const record = event.approvalRecord
  const decision = record?.decision
  if (
    !record ||
    (decision !== 'approve' && decision !== 'decline') ||
    event.sourceRef?.kind !== 'approval'
  ) {
    return false
  }
  const prefix = `${decision}:`
  if (!event.sourceRef.id.startsWith(prefix)) {
    return false
  }
  const attentionId = event.sourceRef.id.slice(prefix.length)
  if (event.id !== studioApprovalDecisionId(attentionId)) {
    return false
  }
  const item = repository.getAttentionItem(event.roomId, attentionId)
  const request = item ? approvalRequestForAttention(repository, item) : null
  const basis =
    request && (repository.latestApprovalRoute(request)?.approvalRecord ?? request.approvalRecord)
  const targets = roomMessageTargetIds(event)
  if (
    !request ||
    request.actor.kind !== 'agent' ||
    !basis ||
    event.causationId !== request.id ||
    event.correlationId !== request.correlationId ||
    targets.length !== 1 ||
    targets[0] !== request.actor.id ||
    (event.subjectAgentId !== undefined && event.subjectAgentId !== request.actor.id) ||
    record.kind !== basis.kind ||
    record.requestId !== basis.requestId ||
    record.requesterId !== basis.requesterId ||
    record.projectId !== basis.projectId ||
    JSON.stringify(record.amount) !== JSON.stringify(basis.amount) ||
    JSON.stringify(record.route) !== JSON.stringify(basis.route)
  ) {
    return false
  }
  if (event.actor.kind === 'agent') {
    return (
      record.route.mode === 'superior' &&
      record.route.approverId === event.actor.id &&
      record.decidedBy === `agent:${event.actor.id}`
    )
  }
  if (event.actor.kind === 'system') {
    return (
      (event.actor.id === 'studio:approval-timeout' && record.decidedBy === 'system:timeout') ||
      (event.actor.id === 'studio:approval-policy' &&
        record.decidedBy === 'auto' &&
        ((record.route.mode === 'auto' && decision === 'approve') ||
          (record.route.mode === 'forbidden' && decision === 'decline')))
    )
  }
  return false
}
