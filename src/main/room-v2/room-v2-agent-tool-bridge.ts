import { StudioPermissionIdSchema } from '../../shared/studio-role-permissions'
import { ZodError } from 'zod'
import {
  captureStudioRoomPermissions,
  studioPermissionPolicyKey,
  studioPermissionCanAdvertise
} from '../studio-messaging/studio-tool-permissions'
import {
  executeStudioPermission,
  type StudioToolEntitlement
} from '../studio-messaging/studio-permission-execution'
import { studioToolProjectResolver } from '../studio-messaging/studio-tool-project'
import { studioApprovalsFor } from '../studio-messaging/studio-approval-runtime'
import type {
  NativeSessionToolRequest,
  NativeSessionToolSet
} from '../../shared/native-session-tool-types'
import type { RoomV2AgentCaller } from '../../shared/room-v2-agent-action-types'
import type { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import type { RoomV2Repository } from './room-v2-repository'
import type { RoomV2AgentActions } from './room-v2-agent-actions'
import type { RoomV2NativeDelivery } from './room-v2-native-delivery'
import { executeRoomAgentTool } from './room-v2-agent-tool-dispatch'
import { roomToolDefinitions } from './room-v2-agent-tool-contract'
import type { StudioOrganizationReader } from '../../shared/studio-organization-read'
import { roomOrganizationTools } from './room-v2-organization-tools'
import {
  roomOrganizationTaskTools,
  type RoomOrganizationTaskOwner
} from './room-v2-organization-task-tool'
import {
  workflowReviewRoundTool,
  type RoomWorkflowReviewRoundHandler
} from './room-v2-workflow-review-tool'
import {
  workflowReviewDeliveryTool,
  type RoomWorkflowReviewDeliveryHandler
} from './room-v2-workflow-review-delivery-tool'
import type { StudioTicketService } from '../studio-tickets/studio-ticket-service'
import { roomTicketTools } from './room-v2-ticket-tools'
import { studioMessagingTools } from '../studio-messaging/studio-agent-messaging'
import { studioApprovalTools } from '../studio-messaging/studio-approval-queue'
import { studioKnowledgeTools } from '../studio-knowledge/studio-knowledge-tools'

export type RoomAgentToolDependencies = {
  repository: RoomV2Repository
  kernel: CollaborationKernelRepository
  delivery: () => RoomV2NativeDelivery
  actions: () => RoomV2AgentActions
  reviewRound?: RoomWorkflowReviewRoundHandler
  reviewDelivery?: RoomWorkflowReviewDeliveryHandler
  organization?: StudioOrganizationReader
  organizationTasks?: () => RoomOrganizationTaskOwner
  tickets?: () => StudioTicketService | null
}

/** In-process capability objects never cross the provider/model or renderer boundary. */
export class RoomV2AgentToolBridge {
  private readonly credentials = new WeakMap<object, () => RoomV2AgentCaller | null>()
  private readonly toolSets = new Map<string, { policyKey: string; tools: NativeSessionToolSet }>()
  private closed = false
  private readonly lifetime = new AbortController()

  constructor(private readonly deps: RoomAgentToolDependencies) {}

  resolveCaller(credential: unknown): RoomV2AgentCaller | null {
    return !this.closed && credential !== null && typeof credential === 'object'
      ? (this.credentials.get(credential)?.() ?? null)
      : null
  }

  toolsForConversation(roomId: string, agentId: string): NativeSessionToolSet {
    if (this.closed) {
      throw new Error('room_agent_tool_closed')
    }
    const permissions =
      this.deps.delivery().permissionContextFor?.(roomId, agentId) ??
      (this.deps.organization
        ? captureStudioRoomPermissions(this.deps.organization(), roomId, agentId)
        : undefined)
    const key = JSON.stringify([roomId, agentId])
    const policyKey = JSON.stringify([
      permissions?.projectId ?? null,
      permissions ? studioPermissionPolicyKey(permissions.snapshot) : 'legacy'
    ])
    const cached = this.toolSets.get(key)
    let tools = cached?.policyKey === policyKey ? cached.tools : undefined
    if (!tools) {
      tools = {
        signal: this.lifetime.signal,
        namespaceKey: `${key}:${policyKey}`,
        forNextTurn: () => this.toolsForConversation(roomId, agentId),
        definitions: [
          ...roomToolDefinitions,
          ...(this.deps.organization ? roomOrganizationTools : []),
          ...(this.deps.organization && this.deps.organizationTasks
            ? roomOrganizationTaskTools
            : []),
          ...(this.deps.tickets ? roomTicketTools : []),
          // Composed beside the tickets, so present whenever tickets are.
          ...(this.deps.tickets
            ? [...studioMessagingTools, ...studioApprovalTools, ...studioKnowledgeTools]
            : []),
          ...(this.deps.reviewRound ? [workflowReviewRoundTool] : []),
          ...(this.deps.reviewDelivery ? [workflowReviewDeliveryTool] : [])
        ].filter(
          (tool) =>
            !permissions ||
            studioPermissionCanAdvertise(
              permissions.snapshot,
              agentId,
              permissions.projectId,
              StudioPermissionIdSchema.parse(tool.name)
            )
        ),
        execute: (request) => this.execute(roomId, agentId, request)
      }
      this.toolSets.set(key, { policyKey, tools })
    }
    return tools
  }

  close(): void {
    this.closed = true
    this.lifetime.abort()
    this.toolSets.clear()
  }

  private async execute(roomId: string, agentId: string, request: NativeSessionToolRequest) {
    const credential = Object.freeze({})
    try {
      if (this.closed) {
        throw new Error('room_agent_tool_closed')
      }
      const scope = await this.deps.delivery().resolveToolCaller(roomId, agentId, request)
      if (this.closed) {
        throw new Error('room_agent_tool_closed')
      }
      if (!scope.isCurrent()) {
        throw new Error('room_agent_tool_turn_denied')
      }
      const actions = this.deps.actions()
      actions.authority.caller(scope.caller, roomId, scope.seenSequence)
      this.credentials.set(credential, () => (scope.isCurrent() ? scope.caller : null))
      const invoke = async (args: unknown, entitlement?: StudioToolEntitlement) => {
        const current = await this.deps.delivery().resolveToolCaller(roomId, agentId, request)
        if (this.closed || !current.isCurrent()) {
          throw new Error('room_agent_tool_turn_denied')
        }
        actions.authority.caller(current.caller, roomId, current.seenSequence)
        return executeRoomAgentTool(
          this.deps,
          roomId,
          agentId,
          { ...request, arguments: args },
          {
            ...current,
            isCurrent: () =>
              !this.closed && current.isCurrent() && (entitlement?.isCurrent() ?? true)
          },
          entitlement
        )
      }
      const permissions = scope.permissionContext
      const organization = this.deps.organization
      if (!permissions || !organization) {
        if (
          organization &&
          captureStudioRoomPermissions(organization(), roomId, agentId).snapshot.roles.some(
            (role) => role.permissions
          )
        ) {
          throw new Error('room_agent_tool_policy_unverifiable')
        }
        return await invoke(request.arguments)
      }
      return await executeStudioPermission({
        events: this.deps.repository.runtimeEvents,
        organization,
        agentId,
        snapshot: permissions.snapshot,
        request: {
          ...request,
          isCurrent: () =>
            !this.closed &&
            scope.isCurrent() &&
            !!organization().agents.some(
              (agent) =>
                agent.agentId === agentId &&
                !agent.disabled &&
                agent.system === request.binding.agent
            )
        },
        projectForArguments: studioToolProjectResolver(
          request.tool,
          permissions.projectId,
          organization,
          () => this.deps.tickets?.()?.list() ?? [],
          {
            caller: { agentId, roomId },
            approval: (roomId, attentionId) =>
              studioApprovalsFor(this.deps.repository).projectForApproval(roomId, attentionId),
            grant: (id) =>
              this.deps.kernel.getGrant(id)?.constraints?.organizationTasks?.projectId ?? null,
            contract: (id) => {
              const intent = this.deps.kernel.getWorkflowReviewIntentByContractRound(id, 0)
              const projects = new Set(
                [intent?.organizationTask?.projectId, intent?.n8nTask?.projectId].filter(
                  (project): project is string => typeof project === 'string'
                )
              )
              return projects.size === 1 ? (projects.values().next().value ?? null) : null
            }
          }
        ),
        homeRoomId: () => roomId,
        approvals: studioApprovalsFor(this.deps.repository),
        invoke
      })
    } catch (error) {
      // Parsing/provider errors can contain bodies and local paths; return only stable Room codes.
      const taskTool = roomOrganizationTaskTools.some((tool) => tool.name === request.tool)
      const taskCode =
        error instanceof ZodError
          ? error.issues.find(
              (issue) =>
                issue.code === 'custom' &&
                /^(studio_task_|organization_task_|n8n_review_)[a-z_]+$/.test(issue.message)
            )?.message
          : error instanceof Error
            ? error.message
            : null
      const text =
        taskTool &&
        taskCode &&
        /^(studio_task_|organization_task_|n8n_review_)[a-z_]+$/.test(taskCode)
          ? taskCode
          : error instanceof Error && /^room_[a-z_]+$/.test(error.message)
            ? error.message
            : 'room_agent_tool_invalid_request'
      return { success: false, text }
    } finally {
      this.credentials.delete(credential)
    }
  }
}
