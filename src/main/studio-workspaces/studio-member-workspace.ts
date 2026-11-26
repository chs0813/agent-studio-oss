import { z } from 'zod'
import { STUDIO_TOOL_NAMES } from '../../shared/studio-role-permissions'
import { StudioAgentWorkspaceRequestSchema } from '../../shared/studio-agent-workspace'
import type { ManagedAgentDirectorySnapshot } from '../../shared/managed-agent-directory-types'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import type { StudioOrganizationReader } from '../../shared/studio-organization-read'
import type { StudioAgentWorkspaceMigrationResult } from '../../shared/studio-agent-workspace-migration'
import type { StudioToolEntitlement } from '../studio-messaging/studio-permission-execution'
import { studioToolProject } from '../studio-messaging/studio-tool-project'
import type { StudioTicketService } from '../studio-tickets/studio-ticket-service'
import {
  requirePostInJurisdiction,
  requireUnitInJurisdiction,
  type StudioJurisdiction
} from '../studio-tickets/studio-organization-jurisdiction'

export const MemberWorkspaceSchema = z
  .object({
    roleId: z.string().min(1),
    agentId: z.string().min(1),
    projectId: z.string().nullable().default(null),
    workspace: StudioAgentWorkspaceRequestSchema
  })
  .strict()

export const memberWorkspaceTool = {
  name: STUDIO_TOOL_NAMES.setMemberWorkspace,
  description:
    'Move the default working directory of a post holder within your jurisdiction (the 总管: everyone; a department lead: their own units), for example onto the department project directory with workspace={kind:"project-directory", departmentId}. To run members in parallel on separate checkouts of the project, give each one an existing folder inside the project directory with workspace={kind:"project-subfolder", departmentId, path} (path relative to the project directory, or absolute inside it; for example "wt-D6"). The member must be idle; a busy or running member is refused and keeps the old directory. Earlier sessions and files stay where they are.',
  inputSchema: z.toJSONSchema(MemberWorkspaceSchema)
}

/** The host side the tool needs: the Agents, where their workspaces run, and the guarded move. */
export type StudioMemberWorkspaceHost = {
  agents: () => readonly ManagedAgentInstance[]
  hostOf: (workspaceId: string) => string | null
  migrate: (value: unknown) => Promise<StudioAgentWorkspaceMigrationResult>
}

/**
 * A lead moves a member of their own units to another default directory without a ticket. The
 * move itself is the original migration owner, which refuses a busy or running member.
 */
export async function setMemberWorkspace(
  deps: StudioMemberWorkspaceHost & {
    authorize: (agentId: string) => StudioJurisdiction | null
    directory: () => ManagedAgentDirectorySnapshot
    organization: StudioOrganizationReader
  },
  callerId: string,
  input: unknown
) {
  const jurisdiction = deps.authorize(callerId)
  const request = MemberWorkspaceSchema.parse(input)
  const snapshot = deps.organization()
  if (jurisdiction) {
    requirePostInJurisdiction(snapshot, jurisdiction, request.roleId)
    if (request.workspace.kind !== 'department-default') {
      requireUnitInJurisdiction(jurisdiction, request.workspace.departmentId)
    }
  }
  const holder = snapshot.agents.find(
    (entry) => entry.agentId === request.agentId && !entry.disabled
  )
  const agent = deps.agents().find((entry) => entry.id === request.agentId)
  if (
    !agent ||
    !holder?.assignments.some(
      (entry) => entry.projectId === request.projectId && entry.roleIds.includes(request.roleId)
    )
  ) {
    throw new Error('studio_member_workspace_holder_missing')
  }
  const hostId = deps.hostOf(agent.workspaceId)
  if (!hostId) {
    throw new Error('studio_agent_workspace_host_unsupported')
  }
  const result = await deps.migrate({
    agentId: agent.id,
    expectedRevision: deps.directory().revision,
    source: { workspaceId: agent.workspaceId, hostId, workspacePath: agent.workspacePath ?? null },
    workspacePreparation: request.workspace
  })
  return {
    agentId: agent.id,
    workspacePath: result.instance.workspacePath ?? null,
    previousWorkspacePath: result.previousWorkspace.workspacePath,
    privateExecutionState: result.privateExecutionState
  }
}

/** The Room tool entry: authorizes like the other organization tools, then moves the member. */
export function runMemberWorkspaceTool(
  tickets: Pick<StudioTicketService, 'organizationAdmin' | 'memberWorkspaces' | 'organization'>,
  callerId: string,
  args: unknown,
  entitlement?: StudioToolEntitlement
) {
  const admin = tickets.organizationAdmin
  const host = tickets.memberWorkspaces
  if (!admin || !host) {
    throw new Error('studio_member_workspace_unavailable')
  }
  const tool = memberWorkspaceTool.name
  const project = () =>
    studioToolProject({
      tool,
      arguments: args,
      defaultProjectId: null,
      organization: tickets.organization(),
      tickets: []
    })
  return setMemberWorkspace(
    {
      ...host,
      authorize: (id) =>
        admin.authorize(id, entitlement, tool, entitlement ? project() : undefined),
      directory: () => admin.directory(),
      organization: tickets.organization
    },
    callerId,
    args
  )
}
