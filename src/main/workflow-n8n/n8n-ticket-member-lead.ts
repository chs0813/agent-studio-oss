import type { WorkflowReviewDispatchIntent } from '../../shared/agent-studio/workflow-review-intent'
import type { N8nReviewTaskDependencies } from './n8n-review-task-service'
import { resolveApprovalSuperiorPost } from '../studio-messaging/studio-approval-reporting-line'

/** Notification routing does not change the original ticket's review authority. */
export function resolveTicketMemberLead(
  deps: N8nReviewTaskDependencies,
  intent: WorkflowReviewDispatchIntent
) {
  const snapshot = deps.organization?.()
  if (!snapshot) {
    throw new Error('studio_task_lead_unavailable')
  }
  const superior = resolveApprovalSuperiorPost({
    organization: snapshot,
    requesterId: intent.executorAgentId,
    projectId: intent.n8nTask!.projectId
  })
  const unitId = superior
    ? snapshot.roles.find((role) => role.id === superior.roleId)?.organizationUnitId
    : intent.ticketTask?.unitId
  const unit = snapshot.organizationUnits.find((entry) => entry.id === unitId)
  if (!unit?.roomId) {
    throw new Error('studio_task_lead_room_unavailable')
  }
  const room = deps.room()
  if (
    room.repository.getRoom(unit.roomId)?.status !== 'active' ||
    (superior &&
      !room.repository
        .listMembers(unit.roomId)
        .some((member) => member.agentId === superior.agentId && member.status === 'active'))
  ) {
    throw new Error('studio_task_lead_room_unavailable')
  }
  return { roomId: unit.roomId, agentId: superior?.agentId ?? null }
}
