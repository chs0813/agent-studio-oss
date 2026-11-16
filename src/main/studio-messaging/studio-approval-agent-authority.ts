import type { RoomV2Event } from '../../shared/room-v2-types'
import type { StudioApprovalRecord } from '../../shared/studio-approval-policy'
import type { StudioApprovalDependencies } from './studio-approval-dependencies'

/** Role permission does not replace the original resource's designated legacy reviewer. */
export function canAgentDecideApproval(
  deps: StudioApprovalDependencies,
  request: RoomV2Event,
  record: StudioApprovalRecord | undefined,
  agentId: string
): boolean {
  if (request.externalWritebackAction) {
    return false
  }
  if (record && record.route.mode !== 'superior') {
    return false
  }
  if (record && record.route.source !== 'legacy') {
    return !!deps.policy?.canDecide(record, agentId)
  }
  if (request.decisionMemoAction) {
    return record?.route.approverId === agentId && !!deps.decisionMemoCanDecide?.(request, agentId)
  }
  if (request.ticketApprovalAction) {
    return (
      record?.route.approverId === agentId && !!deps.ticketApprovalCanDecide?.(request, agentId)
    )
  }
  return (
    !!request.discussionExtension &&
    request.discussionExtension.reviewerAgentId === agentId &&
    deps.discussionReviewer?.(request.actor.id) === agentId
  )
}
