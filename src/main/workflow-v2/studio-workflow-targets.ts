import {
  StudioWorkflowAgentTargetSchema,
  type StudioWorkflowResolvedTarget
} from '../../shared/agent-studio/studio-workflow-execution'
import type { WorkflowDefinitionV2 } from '../../shared/agent-studio/workflow-v2-types'
import {
  resolveStudioOrganizationRole,
  type StudioOrganizationSnapshot
} from '../../shared/studio-organization-read'
import { managedAgentWorkspaceHost } from '../native-session/managed-agent-workspace-host'
import { managedAgentWorkspaceProject } from '../native-session/managed-agent-workspace-project'
import type { StudioTicketWorkspace } from '../../shared/studio-ticket'
import type { StudioTicketProjectRef } from '../../shared/studio-ticket-work-fields'
import { readStudioTicketProject } from '../studio-tickets/studio-ticket-project-ref'
import { canonicalDirectory } from '../room-v2/room-v2-native-owner-paths'
import type { NativeWorkflowExecutionAuthorityDeps } from './native-workflow-execution-authority-deps'
import { WorkflowV2Compiler } from './workflow-v2-compiler'
import { createBuiltinWorkflowNodeRegistry } from './workflow-node-registry'

/** Resolves the original organization at admission, then leaves execution identity to the native owner. */
export function resolveStudioWorkflowTargets(input: {
  definition: WorkflowDefinitionV2
  organization: StudioOrganizationSnapshot
  agents: NativeWorkflowExecutionAuthorityDeps['agents']
  projectId: string | null
  workspaces?: readonly StudioTicketWorkspace[]
  projectRef?: StudioTicketProjectRef
  assigneeAgentId?: string
}) {
  const projectReference = input.projectRef
  const sourceProject = readStudioTicketProject({ projectRef: projectReference }, input.agents)
  const targets: StudioWorkflowResolvedTarget[] = []
  const instances = input.agents.getManagedAgentInstances()
  const nodes = input.definition.nodes.map((node) => {
    if (node.type !== 'agent_task') {
      return node
    }
    const target = StudioWorkflowAgentTargetSchema.parse(node.config.target)
    let roleId: string | undefined
    if (target.mode === 'role') {
      roleId = target.roleId
    }
    if (target.mode === 'department') {
      const unit = input.organization.organizationUnits.find(
        (entry) => entry.id === target.unitId && entry.kind !== 'group'
      )
      if (!unit?.leadRoleId) {
        throw new Error(`workflow_department_lead_missing:${node.id}`)
      }
      if (unit.projectId && unit.projectId !== input.projectId) {
        throw new Error(`workflow_target_scope_mismatch:${node.id}`)
      }
      roleId = unit.leadRoleId
    }
    const resolved = roleId
      ? resolveStudioOrganizationRole(input.organization, { roleId, projectId: input.projectId })
      : null
    if (resolved && !resolved.ok) {
      throw new Error(`workflow_${resolved.reason}:${node.id}`)
    }
    const agentId =
      target.mode === 'fixed_agent' ? target.agentId : resolved?.ok ? resolved.agentId : null
    const agent = instances.find((entry) => entry.id === agentId)
    const registered = input.organization.agents.find((entry) => entry.agentId === agentId)
    if (!agent || !registered || agent.disabled || registered.disabled) {
      throw new Error(`workflow_target_agent_unavailable:${node.id}`)
    }
    if (
      input.projectId &&
      !registered.assignments.some((assignment) => assignment.projectId === input.projectId)
    ) {
      throw new Error(`workflow_target_scope_mismatch:${node.id}`)
    }
    const hostId = managedAgentWorkspaceHost(agent.workspaceId, input.agents)
    if (hostId !== 'local') {
      throw new Error(`workflow_target_${hostId ? 'remote_host' : 'host'}_unavailable:${node.id}`)
    }
    const executionWorkspace = projectReference
      ? input.workspaces?.find((workspace) => {
          const execution = workspace.execution
          return (
            execution !== undefined &&
            workspace.hostId === hostId &&
            execution.projectId === projectReference.projectId &&
            execution.repoId === projectReference.repoId &&
            execution.agentId === input.assigneeAgentId &&
            execution.mode ===
              (projectReference.workspaceMode ??
                sourceProject?.project.taskWorkspacePolicy?.mode ??
                'reuse')
          )
        })
      : undefined
    if (
      input.projectRef &&
      (!executionWorkspace ||
        managedAgentWorkspaceHost(executionWorkspace.workspaceId, input.agents) !== hostId)
    ) {
      throw new Error(`workflow_target_project_workspace_unavailable:${node.id}`)
    }
    const workspaceId = executionWorkspace?.workspaceId ?? agent.workspaceId
    const workspacePath = executionWorkspace?.workspacePath ?? agent.workspacePath
    if (!workspacePath) {
      throw new Error(`workflow_target_workspace_unavailable:${node.id}`)
    }
    let approvedRoot: string
    try {
      approvedRoot = canonicalDirectory(workspacePath)
    } catch {
      throw new Error(`workflow_target_workspace_unavailable:${node.id}`)
    }
    if (input.projectId && !input.projectRef) {
      const project = managedAgentWorkspaceProject(agent.workspaceId, input.agents)
      const ticketWorkspace = input.workspaces?.find(
        (workspace) => workspace.workspaceId === agent.workspaceId && workspace.hostId === hostId
      )
      let ownsTicketRoot = false
      if (ticketWorkspace) {
        try {
          ownsTicketRoot = canonicalDirectory(ticketWorkspace.workspacePath) === approvedRoot
        } catch {
          ownsTicketRoot = false
        }
      }
      if (project?.id !== input.projectId && !ownsTicketRoot) {
        throw new Error(`workflow_target_project_unverifiable:${node.id}`)
      }
    }
    targets.push({
      nodeId: node.id,
      agentId: agent.id,
      workspaceId,
      hostId,
      provider: agent.system,
      approvedRoot
    })
    return {
      ...node,
      config: {
        ...node.config,
        target: { mode: 'fixed_agent', agentId: agent.id },
        legacyWorkspaceId: workspaceId,
        nativeSessionMode: 'isolated'
      }
    }
  })
  const definition: WorkflowDefinitionV2 = { ...input.definition, nodes }
  const plan = new WorkflowV2Compiler(createBuiltinWorkflowNodeRegistry()).compile(definition)
  return {
    plan,
    targets,
    resolvedDefinition: definition,
    directoryRevision: input.organization.directoryRevision
  }
}
