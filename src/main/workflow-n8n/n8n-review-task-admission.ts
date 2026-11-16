import type { OrganizationTaskAdmission } from '../../shared/studio-organization-task'
import type { RoomV2OperatorGrant } from '../../shared/room-v2-api-types'
import type { N8nReviewTaskCreate } from '../../shared/workflow-n8n-review-task'
import type { WorkflowReviewDispatchIntent } from '../../shared/agent-studio/workflow-review-intent'
import type { RoomV2Runtime } from '../room-v2/room-v2-runtime'
import { isDeepStrictEqual } from 'node:util'

export function assertN8nReviewTaskNotificationAuthority(
  room: Pick<RoomV2Runtime, 'reviewParticipant' | 'listOperatorGrants'>,
  initial: WorkflowReviewDispatchIntent
): void {
  if (
    !isDeepStrictEqual(
      room.reviewParticipant(initial.roomId, initial.coordinator.roomBinding.agentId),
      initial.coordinator
    )
  ) {
    throw new Error('n8n_review_coordinator_binding_changed')
  }
  const grantId = initial.n8nTask?.coordinatorGrantId
  const grant =
    grantId && room.listOperatorGrants(initial.roomId).find((g) => g.grantId === grantId)
  if (
    !grant ||
    grant.status !== 'active' ||
    !grant.actions?.includes('task.dispatch') ||
    !grant.actions.includes('workflow.advance')
  ) {
    throw new Error('n8n_review_coordination_grant_unavailable')
  }
}

export type N8nReviewTaskAgentAdmission = {
  evidence: OrganizationTaskAdmission
  assertCurrent(): void
}

export function resolveN8nReviewTaskGrant(input: {
  room: Pick<RoomV2Runtime, 'listOperatorGrants' | 'issueOperatorGrant'>
  request: N8nReviewTaskCreate
  existing: WorkflowReviewDispatchIntent | null
  intentId: string
  admission?: N8nReviewTaskAgentAdmission
}): RoomV2OperatorGrant {
  const { room, request, existing, admission } = input
  admission?.assertCurrent()
  const grantId = admission?.evidence.grantId ?? existing?.n8nTask?.coordinatorGrantId
  const grant = grantId
    ? room.listOperatorGrants(request.roomId).find((g) => g.grantId === grantId)
    : (room
        .listOperatorGrants(request.roomId)
        .find(
          (g) =>
            g.subjectAgentId === request.coordinatorAgentId &&
            g.status === 'active' &&
            g.actions?.includes('task.dispatch') &&
            g.actions.includes('workflow.advance')
        ) ??
      room.issueOperatorGrant({
        roomId: request.roomId,
        agentId: request.coordinatorAgentId,
        purpose: 'review_coordination',
        maxRoundTrips: 20,
        idempotencyKey: input.intentId
      }))
  if (!grant || grant.status !== 'active') {
    throw new Error('n8n_review_coordination_grant_unavailable')
  }
  return grant
}
