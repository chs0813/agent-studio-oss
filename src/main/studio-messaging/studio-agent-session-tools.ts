import {
  memberTaskConversationTools,
  executeMemberTaskConversationTool,
  type MemberTaskConversationOwner
} from '../workflow-n8n/n8n-member-task-tool'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import type {
  NativeSessionToolResult,
  NativeSessionToolRequest,
  NativeSessionToolSet
} from '../../shared/native-session-tool-types'
import type { StudioOrganizationReader } from '../../shared/studio-organization-read'
import type { RoomV2Repository } from '../room-v2/room-v2-repository'
import {
  executeRoomOrganizationTool,
  roomOrganizationTools
} from '../room-v2/room-v2-organization-tools'
import { executeRoomTicketTool, roomTicketTools } from '../room-v2/room-v2-ticket-tools'
import { studioAgentHomeRoomId } from './studio-agent-home-room'
import { chiefTicketView, studioTicketActionRoom } from './studio-chief-ticket-view'
import type { StudioTicketService } from '../studio-tickets/studio-ticket-service'
import type { StudioAgentMessaging } from './studio-agent-messaging'
import { studioMessagingTools } from './studio-agent-messaging'
import type { StudioApprovalQueue } from './studio-approval-queue'
import { studioApprovalTools } from './studio-approval-queue'
import * as knowledge from '../studio-knowledge/studio-knowledge-tools'
import { SESSION_TICKET_TOOLS } from './studio-session-ticket-tools'
import {
  executeSessionTicketTaskTool,
  sessionTicketTaskTools,
  type SessionTicketTaskDependencies
} from './studio-session-ticket-task-tools'
import { executeStudioPermission, type StudioToolEntitlement } from './studio-permission-execution'
import { StudioPermissionIdSchema } from '../../shared/studio-role-permissions'
import { studioToolProjectResolver } from './studio-tool-project'
import * as feishu from '../feishu-support/feishu-support-tool'
import {
  captureStudioPermissions,
  studioPermissionCanAdvertise,
  studioPermissionPolicyKey,
  type StudioPermissionSnapshot,
  type StudioPermissionContext
} from './studio-tool-permissions'

type Dependencies = {
  memberTasks?: () => MemberTaskConversationOwner & Partial<SessionTicketTaskDependencies['tasks']>
  /** The caller's Room binding, the coordinator for ticket tasks dispatched from this session. */
  roomParticipant?: SessionTicketTaskDependencies['participant']
  repository: Pick<RoomV2Repository, 'listRooms' | 'listMembers'> &
    Partial<Pick<RoomV2Repository, 'runtimeEvents'>>
  organization: StudioOrganizationReader
  tickets: () => StudioTicketService | null
  messaging: StudioAgentMessaging
  approvals: StudioApprovalQueue
  projectForBinding?: (binding: NativeSessionBinding) => string | null
  feishu?: feishu.FeishuSupportSessionTools
}

/**
 * The organization, ticket, messaging and approval tools an Agent has in its own session, the one
 * the operator talks to it in, not only in a Room turn. Work it hands out is anchored to its home
 * Room (the 总管's Room, or the department Room it leads), where results and answers arrive.
 */
export class StudioAgentSessionTools {
  private readonly toolSets = new Map<string, { policyKey: string; tools: NativeSessionToolSet }>()
  private readonly lifetime = new AbortController()

  constructor(private readonly deps: Dependencies) {}

  resolve(binding: NativeSessionBinding): NativeSessionToolSet | undefined {
    const agentId = binding.managedAgentId
    if (this.lifetime.signal.aborted || !agentId) {
      return undefined
    }
    const snapshot = this.deps.organization()
    if (
      !snapshot.agents.some(
        (agent) => agent.agentId === agentId && !agent.disabled && agent.system === binding.agent
      )
    ) {
      return undefined
    }
    const projectId = this.deps.projectForBinding?.(binding) ?? null
    const frozen = captureStudioPermissions(snapshot, agentId)
    const policyKey = studioPermissionPolicyKey(frozen)
    const hasBot = !!this.deps.feishu?.hasBot(agentId)
    const key = JSON.stringify([agentId, binding.agent, projectId, hasBot])
    const cached = this.toolSets.get(key)
    let tools = cached?.policyKey === policyKey ? cached.tools : undefined
    if (!tools) {
      tools = {
        signal: this.lifetime.signal,
        namespaceKey: `studio-agent-session:${binding.agent}:${agentId}:${projectId ?? 'unscoped'}:${policyKey}${hasBot ? ':feishu' : ''}`,
        definitions: [
          ...roomOrganizationTools.filter((tool) => tool.name !== 'studio_resolve_role'),
          // Reuse the Room definitions, including the single HireSubmissionSchema and exception guidance.
          ...(this.deps.tickets()
            ? roomTicketTools.filter((tool) => SESSION_TICKET_TOOLS.has(tool.name))
            : []),
          ...(this.deps.memberTasks ? memberTaskConversationTools : []),
          ...(this.deps.memberTasks && this.deps.roomParticipant ? sessionTicketTaskTools : []),
          ...studioMessagingTools,
          ...studioApprovalTools,
          ...knowledge.studioKnowledgeTools,
          ...(hasBot ? feishu.feishuSupportTools : [])
        ].filter((tool) => {
          const id = StudioPermissionIdSchema.parse(tool.name)
          return studioPermissionCanAdvertise(frozen, agentId, projectId, id)
        }),
        forNextTurn: (nextBinding) => {
          const next =
            nextBinding.managedAgentId === agentId ? this.resolve(nextBinding) : undefined
          if (!next) {
            throw new Error('studio_session_tool_authority_unavailable')
          }
          return next
        },
        execute: (request) =>
          request.binding.managedAgentId === agentId
            ? this.executeWithPermissions(agentId, projectId, frozen, request)
            : Promise.resolve({ success: false, text: 'studio_session_tool_caller_denied' })
      }
      this.toolSets.set(key, { policyKey, tools })
    }
    return tools
  }

  close(): void {
    this.lifetime.abort()
    this.toolSets.clear()
  }

  private executeWithPermissions(
    agentId: string,
    projectId: string | null,
    snapshot: StudioPermissionSnapshot,
    request: NativeSessionToolRequest
  ): Promise<NativeSessionToolResult> {
    const hiringRoom = request.tool === 'studio_request_hire' ? this.homeRoomId(agentId) : null
    return executeStudioPermission({
      agentId,
      snapshot,
      request: {
        ...request,
        isCurrent: () =>
          !this.lifetime.signal.aborted &&
          request.isCurrent() &&
          (request.tool !== 'studio_request_hire' || this.homeRoomId(agentId) === hiringRoom) &&
          this.deps
            .organization()
            .agents.some(
              (agent) =>
                agent.agentId === agentId &&
                !agent.disabled &&
                agent.system === request.binding.agent
            )
      },
      projectForArguments: studioToolProjectResolver(
        request.tool,
        projectId,
        this.deps.organization,
        () => this.deps.tickets()?.list() ?? [],
        {
          caller: { agentId, roomId: hiringRoom },
          contract: (contractId) => {
            const owner = this.deps.memberTasks?.()
            try {
              return (
                owner?.getForMember?.(
                  { contractId },
                  { binding: request.binding, isCurrent: request.isCurrent }
                ).projectId ?? null
              )
            } catch {
              return null
            }
          },
          approval: (roomId, attentionId) =>
            this.deps.approvals.projectForApproval(roomId, attentionId)
        }
      ),
      homeRoomId: () => this.homeRoomId(agentId),
      approvals: this.deps.approvals,
      organization: this.deps.organization,
      events: this.deps.repository.runtimeEvents,
      invoke: (args, entitlement) =>
        this.execute(
          agentId,
          request.tool,
          args,
          { ...request, arguments: args, isCurrent: entitlement?.isCurrent ?? request.isCurrent },
          { snapshot, projectId },
          entitlement
        )
    })
  }

  /** The Room the Agent's own work is anchored to, or null when it has none yet. */
  homeRoomId(agentId: string): string | null {
    return studioAgentHomeRoomId(this.deps.repository, this.deps.organization, agentId)
  }

  private async execute(
    agentId: string,
    tool: string,
    args: unknown,
    request: NativeSessionToolRequest,
    permissionContext: StudioPermissionContext,
    entitlement?: StudioToolEntitlement
  ): Promise<NativeSessionToolResult> {
    try {
      const taskMessage =
        this.deps.memberTasks &&
        (await executeMemberTaskConversationTool(this.deps.memberTasks(), tool, args, {
          binding: request.binding,
          isCurrent: request.isCurrent
        }))
      if (taskMessage) {
        return taskMessage
      }
      const messaged = await this.deps.messaging.execute(tool, args, {
        agentId,
        currentRoomId: null,
        binding: request.binding,
        turnId: request.turnId,
        isCurrent: request.isCurrent,
        permissionContext
      })
      if (messaged) {
        return messaged
      }
      if (!request.isCurrent()) {
        return { success: false, text: 'studio_permission_caller_denied' }
      }
      const approval =
        this.deps.approvals.execute(tool, args, { agentId, roomId: this.homeRoomId(agentId) }) ??
        (await knowledge.executeStudioKnowledgeTool(tool, args)) ??
        (await feishu.executeFeishuSupportTool(this.deps.feishu, agentId, tool, args))
      if (approval) {
        return approval
      }
      const owner = this.deps.memberTasks?.()
      const ticketTask =
        owner && this.deps.roomParticipant
          ? await executeSessionTicketTaskTool(
              {
                tasks: owner,
                tickets: () => this.deps.tickets()?.list() ?? [],
                participant: this.deps.roomParticipant,
                homeRoomId: (id) => this.homeRoomId(id)
              },
              agentId,
              tool,
              args,
              request
            )
          : null
      if (ticketTask) {
        return ticketTask
      }
      const organization = executeRoomOrganizationTool(
        tool,
        args,
        this.deps.organization,
        this.deps.organization().agents.map((agent) => agent.agentId)
      )
      if (organization) {
        return organization
      }
      const tickets = this.deps.tickets()
      if (tickets && SESSION_TICKET_TOOLS.has(tool)) {
        if (tool === 'studio_list_tickets') {
          const own = chiefTicketView(tickets.list(), this.deps.organization(), agentId)
          return { success: true, text: JSON.stringify(own) }
        }
        const roomId = studioTicketActionRoom(tickets.list(), agentId, tool, args, () =>
          this.homeRoomId(agentId)
        )
        if (!roomId) {
          return {
            success: false,
            text: 'studio_home_room_missing: this Agent has no 总管 or department Room yet'
          }
        }
        const result = await executeRoomTicketTool(
          tool,
          args,
          { kind: 'agent', roomId, agentId },
          tickets,
          entitlement
        )
        if (result) {
          return {
            ...result,
            text: `${result.text}\n[结果和后续回复会出现在 Room ${roomId}，并在那里唤醒你]`
          }
        }
      }
      return { success: false, text: `studio_session_tool_unknown: ${tool}` }
    } catch (error) {
      return { success: false, text: error instanceof Error ? error.message : String(error) }
    }
  }
}
