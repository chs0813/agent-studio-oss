import { roomToolInputs } from './room-v2-agent-tool-contract'
import type { NativeSessionToolRequest } from '../../shared/native-session-tool-types'
import type { StudioToolEntitlement } from '../studio-messaging/studio-permission-execution'
import type { RoomV2NativeDelivery } from './room-v2-native-delivery'
import type { RoomAgentToolDependencies } from './room-v2-agent-tool-bridge'
import { executeRoomOrganizationTool } from './room-v2-organization-tools'
import {
  executeRoomOrganizationTask,
  roomOrganizationTaskTools
} from './room-v2-organization-task-tool'
import { TicketMemberTaskCreateSchema } from '../../shared/studio-ticket-member-task'
import {
  executeRoomWorkflowReviewRound,
  workflowReviewRoundTool
} from './room-v2-workflow-review-tool'
import {
  executeRoomWorkflowReviewDelivery,
  workflowReviewDeliveryTool
} from './room-v2-workflow-review-delivery-tool'
import { executeRoomTicketTool, linkedContractId, splitTicketId } from './room-v2-ticket-tools'
import { readRoomAgentToolContext } from './room-v2-agent-tool-context'
import { executeStudioKnowledgeTool } from '../studio-knowledge/studio-knowledge-tools'

export async function executeRoomAgentTool(
  deps: RoomAgentToolDependencies,
  roomId: string,
  agentId: string,
  request: NativeSessionToolRequest,
  scope: Awaited<ReturnType<RoomV2NativeDelivery['resolveToolCaller']>>,
  entitlement?: StudioToolEntitlement
) {
  const actions = deps.actions()
  const studio = deps.tickets?.() ?? null
  const messaged = await studio?.messaging?.execute(request.tool, request.arguments, {
    agentId,
    currentRoomId: roomId,
    binding: request.binding,
    turnId: request.turnId,
    isCurrent: scope.isCurrent,
    permissionContext: scope.permissionContext
  })
  if (messaged) {
    return messaged
  }
  const approval = studio?.approvals?.execute(request.tool, request.arguments, {
    agentId,
    roomId
  })
  if (approval) {
    return approval
  }
  const knowledge = studio
    ? await executeStudioKnowledgeTool(request.tool, request.arguments)
    : null
  if (knowledge) {
    return knowledge
  }
  const tickets = deps.tickets?.() ?? null
  const ticketResult = tickets
    ? await executeRoomTicketTool(
        request.tool,
        request.arguments,
        { kind: 'agent', roomId, agentId },
        tickets,
        entitlement
      )
    : null
  if (ticketResult) {
    return ticketResult
  }
  if (
    deps.organization &&
    deps.organizationTasks &&
    roomOrganizationTaskTools.some((tool) => tool.name === request.tool)
  ) {
    const { ticketId, rest } = splitTicketId(request.arguments)
    const ticketTask = TicketMemberTaskCreateSchema.safeParse(request.arguments).success
    const result = await executeRoomOrganizationTask({
      tool: request.tool,
      arguments: ticketTask ? request.arguments : rest,
      binding: request.binding,
      scope: { ...scope, isCurrent: () => scope.isCurrent() },
      kernel: deps.kernel,
      rooms: deps.repository,
      organization: deps.organization,
      tasks: deps.organizationTasks()
    })
    const contractId = ticketId ? linkedContractId(result.text) : null
    if (!ticketTask && tickets && ticketId && contractId) {
      try {
        tickets.linkTask({ kind: 'agent', roomId, agentId }, ticketId, contractId)
      } catch {
        // The task stands on its own; only the ticket's list of member tasks misses it.
        console.warn('[room-v2] ticket task link refused', {
          code: 'studio_ticket_link_denied'
        })
      }
    }
    return result
  }
  if (deps.organization) {
    const result = executeRoomOrganizationTool(
      request.tool,
      request.arguments,
      deps.organization,
      deps.repository
        .listMembers(roomId)
        .filter((member) => member.status === 'active')
        .map((member) => member.agentId)
    )
    if (result) {
      return result
    }
  }
  if (request.tool === workflowReviewDeliveryTool.name && deps.reviewDelivery) {
    return executeRoomWorkflowReviewDelivery({
      arguments: request.arguments,
      scope: { ...scope, isCurrent: () => scope.isCurrent() },
      kernel: deps.kernel,
      handler: deps.reviewDelivery
    })
  }
  if (request.tool === workflowReviewRoundTool.name && deps.reviewRound) {
    return await executeRoomWorkflowReviewRound({
      arguments: request.arguments,
      scope: { ...scope, isCurrent: () => scope.isCurrent() },
      kernel: deps.kernel,
      handler: deps.reviewRound
    })
  }
  if (request.tool === 'room_begin_item') {
    if (!scope.isCurrent()) {
      throw new Error('room_native_tool_caller_changed')
    }
    const item = deps.repository.briefs.items.begin(
      roomId,
      { kind: 'agent', id: agentId },
      request.arguments
    )
    return { success: true, text: JSON.stringify(item) }
  }
  if (request.tool === 'room_update_brief') {
    const edit = roomToolInputs.room_update_brief.parse(request.arguments)
    if (!scope.isCurrent()) {
      throw new Error('room_native_tool_caller_changed')
    }
    const brief = deps.repository.briefs.publish(
      roomId,
      { kind: 'agent', id: agentId },
      edit.summary,
      edit.parentId
    )
    return { success: true, text: JSON.stringify(brief) }
  }
  if (request.tool === 'room_get_context') {
    return readRoomAgentToolContext({
      tickets: studio,
      roomId,
      agentId,
      request,
      scope,
      actions,
      kernel: deps.kernel,
      repository: deps.repository
    })
  }
  throw new Error('room_agent_tool_unknown')
}
