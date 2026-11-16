import {
  memberTaskConversationTools,
  executeMemberTaskConversationTool
} from '../workflow-n8n/n8n-member-task-tool'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import { STUDIO_TOOL_NAMES } from '../../shared/studio-role-permissions'
import { createHash } from 'node:crypto'
import { z } from 'zod'
import {
  OrganizationTaskCreateSchema,
  type OrganizationTaskAdmission
} from '../../shared/studio-organization-task'
import {
  resolveStudioOrganizationRole,
  scopeStudioOrganization,
  type StudioOrganizationReader
} from '../../shared/studio-organization-read'
import { ROOM_LOCAL_OPERATOR_ID } from '../../shared/room-v2-types'
import type { RoomV2NativeDelivery } from './room-v2-native-delivery'
import type { RoomV2Repository } from './room-v2-repository'
import type { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import type { N8nReviewTaskService } from '../workflow-n8n/n8n-review-task-service'
import { chooseCrossSystemReviewer } from './organization-task-reviewer'
import { reportMissingReviewer } from './organization-task-reviewer-wait'
import {
  TicketMemberTaskCreateSchema,
  TicketMemberTaskReviewSchema
} from '../../shared/studio-ticket-member-task'
import { assertTicketTaskLead } from '../studio-tickets/studio-ticket-member-admission'

const readSchema = z.object({ contractId: z.string().trim().min(1).max(240) }).strict()
export const roomOrganizationTaskTools = [
  {
    name: STUDIO_TOOL_NAMES.createReviewTask,
    description:
      'Create a persistent member task on an open department ticket. The assigned lead or current department lead may dispatch to a department post without a project or extra grant. Omit reviewerRoleId for lead review; specifying a reviewer preserves independent cross-system review before lead acceptance. Without ticketId, the original human grant and three distinct participants are required.',
    inputSchema: z.toJSONSchema(
      OrganizationTaskCreateSchema.partial({ grantId: true }).extend({
        ticketId: z
          .string()
          .trim()
          .min(1)
          .max(240)
          .optional()
          .describe('The ticket this task serves, when you lead a department working on one.')
      })
    )
  },
  {
    name: STUDIO_TOOL_NAMES.reviewMemberTask,
    description:
      'As the ticket lead, accept, return or cancel a member task. Include the exact task round and concrete review note. Repeating the same decision is idempotent; a different decision for that round is refused.',
    inputSchema: z.toJSONSchema(TicketMemberTaskReviewSchema)
  },
  ...memberTaskConversationTools
]
type Scope = Awaited<ReturnType<RoomV2NativeDelivery['resolveToolCaller']>>
export type RoomOrganizationTaskOwner = Pick<N8nReviewTaskService, 'createFromAgent' | 'get'> &
  Partial<
    Pick<
      N8nReviewTaskService,
      | 'createFromTicket'
      | 'reviewMemberTask'
      | 'getForMember'
      | 'messageMemberTask'
      | 'recordDirectMessageStatus'
    >
  >

export async function executeRoomOrganizationTask(input: {
  tool: string
  arguments: unknown
  binding?: NativeSessionBinding
  scope: Scope
  kernel: CollaborationKernelRepository
  rooms: RoomV2Repository
  organization: StudioOrganizationReader
  tasks: RoomOrganizationTaskOwner
}) {
  const authorization = input.scope.reviewAuthorization
  if (!authorization || !input.scope.isCurrent()) {
    throw new Error('room_review_coordinator_denied')
  }
  const host = {
    authorization,
    assertCurrent: () => {
      if (!input.scope.isCurrent()) {
        throw new Error('room_review_coordinator_denied')
      }
    }
  }
  if (input.tool === STUDIO_TOOL_NAMES.messageMemberTask && input.binding) {
    return (await executeMemberTaskConversationTool(input.tasks, input.tool, input.arguments, {
      binding: input.binding,
      isCurrent: input.scope.isCurrent
    }))!
  }
  if (input.tool === STUDIO_TOOL_NAMES.reviewMemberTask) {
    if (!input.tasks.reviewMemberTask) {
      throw new Error('studio_task_owner_unavailable')
    }
    return {
      success: true,
      text: JSON.stringify(await input.tasks.reviewMemberTask(input.arguments, host))
    }
  }
  if (
    input.tool === STUDIO_TOOL_NAMES.createReviewTask &&
    TicketMemberTaskCreateSchema.safeParse(input.arguments).success
  ) {
    if (!input.tasks.createFromTicket) {
      throw new Error('studio_task_owner_unavailable')
    }
    return {
      success: true,
      text: JSON.stringify(await input.tasks.createFromTicket(input.arguments, host))
    }
  }
  if (input.tool === 'studio_get_review_task') {
    const request = readSchema.parse(input.arguments)
    const initial = input.kernel.getWorkflowReviewIntentByContractRound(request.contractId, 0)
    if (initial?.ticketTask) {
      if (
        ![
          initial.executorAgentId,
          initial.reviewerAgentId,
          initial.coordinator.roomBinding.agentId
        ].includes(authorization.agentId)
      ) {
        assertTicketTaskLead({
          ticket: input.kernel.tickets.get(initial.ticketTask.ticketId),
          organization: input.organization(),
          callerAgentId: authorization.agentId
        })
      }
      return { success: true, text: JSON.stringify(input.tasks.get(request)) }
    }
    if (initial?.roomId !== authorization.roomId) {
      throw new Error('organization_task_scope_denied')
    }
    return { success: true, text: JSON.stringify(input.tasks.get(request)) }
  }
  const request = OrganizationTaskCreateSchema.parse(input.arguments)
  const grant = input.kernel.getGrant(request.grantId)
  const policy = grant?.constraints?.organizationTasks
  if (!grant || !policy) {
    throw new Error('organization_task_policy_required')
  }
  const snapshot = () =>
    scopeStudioOrganization(
      input.organization(),
      input.rooms
        .listMembers(authorization.roomId)
        .filter((member) => member.status === 'active')
        .map((member) => member.agentId)
    )
  const initialSnapshot = snapshot()
  const resolve = (roleId: string) => {
    const resolution = resolveStudioOrganizationRole(initialSnapshot, {
      roleId,
      projectId: policy.projectId
    })
    if (!resolution.ok) {
      throw new Error(`organization_task_${resolution.reason}`)
    }
    return resolution.agentId
  }
  const key = createHash('sha256')
    .update(
      JSON.stringify([
        authorization.roomId,
        authorization.agentId,
        request.grantId,
        request.idempotencyKey
      ])
    )
    .digest('hex')
  const intentId = `n8n-review-task:${createHash('sha256').update(key).digest('hex')}`
  const existing = input.kernel.getWorkflowReviewIntent(intentId)
  const executorAgentId = existing?.executorAgentId ?? resolve(request.executorRoleId)
  if (request.reviewerRoleId && !policy.reviewerRoleIds.includes(request.reviewerRoleId)) {
    throw new Error('organization_task_grant_denied')
  }
  const choice = existing
    ? null
    : chooseCrossSystemReviewer({
        snapshot: initialSnapshot,
        projectId: policy.projectId,
        executorAgentId,
        allowedRoleIds: policy.reviewerRoleIds,
        ...(request.reviewerRoleId ? { requestedRoleId: request.reviewerRoleId } : {})
      })
  if (choice && !choice.ok) {
    return reportMissingReviewer({
      rooms: input.rooms,
      organization: input.organization,
      projectId: policy.projectId,
      coordinatorRoomId: authorization.roomId,
      key,
      title: request.title,
      choice
    })
  }
  const reviewerRoleId =
    choice?.roleId ?? existing?.organizationTask?.reviewerRoleId ?? request.reviewerRoleId ?? ''
  const reviewerAgentId = existing?.reviewerAgentId ?? choice?.agentId ?? resolve(reviewerRoleId)
  const evidence: OrganizationTaskAdmission = {
    grantId: grant.grantId,
    grantVersion: grant.versionHash,
    projectId: policy.projectId,
    directoryRevision:
      existing?.organizationTask?.directoryRevision ?? initialSnapshot.directoryRevision,
    coordinatorRoleId: policy.coordinatorRoleId,
    executorRoleId: request.executorRoleId,
    reviewerRoleId,
    ...(policy.feedbackRoutes
      ? {
          feedbackRoutes:
            existing?.organizationTask?.feedbackRoutes ??
            policy.feedbackRoutes.map((route) => ({
              id: route.id,
              event: route.event,
              ...(route.includeSupervisor === undefined
                ? {}
                : { includeSupervisor: route.includeSupervisor }),
              ...(route.afterSeconds === undefined ? {} : { afterSeconds: route.afterSeconds }),
              targets: route.targetRoleIds.map((roleId) => {
                const resolved = resolveStudioOrganizationRole(initialSnapshot, {
                  roleId,
                  projectId: policy.projectId
                })
                return resolved.ok
                  ? { roleId, agentId: resolved.agentId }
                  : { roleId, agentId: null, reason: resolved.reason }
              })
            }))
        }
      : {}),
    requestHash: `sha256:${createHash('sha256').update(JSON.stringify(request)).digest('hex')}`
  }
  const assertCurrent = () => {
    if (!input.scope.isCurrent()) {
      throw new Error('room_agent_tool_turn_denied')
    }
    const current = input.kernel.getGrant(grant.grantId)
    const currentSnapshot = snapshot()
    const coordinator = resolveStudioOrganizationRole(currentSnapshot, {
      roleId: policy.coordinatorRoleId,
      projectId: policy.projectId
    })
    if (
      current?.issuedBy !== ROOM_LOCAL_OPERATOR_ID ||
      current.versionHash !== grant.versionHash ||
      !policy.executorRoleIds.includes(request.executorRoleId) ||
      !policy.reviewerRoleIds.includes(reviewerRoleId) ||
      request.maxRework > policy.maxRework ||
      !coordinator.ok ||
      coordinator.agentId !== authorization.agentId ||
      (!existing && currentSnapshot.directoryRevision !== initialSnapshot.directoryRevision) ||
      ![executorAgentId, reviewerAgentId].every((id) =>
        currentSnapshot.agents.some((agent) => agent.agentId === id)
      )
    ) {
      throw new Error('organization_task_grant_denied')
    }
    for (const action of ['task.dispatch', 'workflow.advance'] as const) {
      if (
        !input.kernel.authorizeGrant({
          grantId: grant.grantId,
          subjectAgentId: authorization.agentId,
          scope: { kind: 'room', id: authorization.roomId },
          action,
          at: new Date().toISOString()
        }).allowed
      ) {
        throw new Error('organization_task_grant_denied')
      }
    }
  }
  assertCurrent()
  const result = await input.tasks.createFromAgent(
    {
      projectId: policy.projectId,
      roomId: authorization.roomId,
      coordinatorAgentId: authorization.agentId,
      executorAgentId,
      reviewerAgentId,
      title: request.title,
      prompt: request.prompt,
      reviewCriteria: request.reviewCriteria,
      maxRework: request.maxRework,
      authorizeCoordinator: true,
      idempotencyKey: key
    },
    { evidence, assertCurrent }
  )
  return { success: true, text: JSON.stringify(result) }
}
