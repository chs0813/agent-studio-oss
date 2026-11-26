import { z } from 'zod'
import { STUDIO_TOOL_NAMES } from '../../shared/studio-role-permissions'
import type {
  StudioOrganizationSnapshot,
  StudioOrganizationReader
} from '../../shared/studio-organization-read'
import type { StudioTicket } from '../../shared/studio-ticket'
import { studioWorkflowRunner } from '../studio-workflows/studio-workflow-runner'

const approvalTools = new Set<string>([
  STUDIO_TOOL_NAMES.listApprovals,
  STUDIO_TOOL_NAMES.decideApproval
])
const ticketTools = new Set<string>([
  STUDIO_TOOL_NAMES.deliverTicket,
  STUDIO_TOOL_NAMES.reviewTicket,
  STUDIO_TOOL_NAMES.decideHire,
  STUDIO_TOOL_NAMES.decideStaffing
])
const roleTools = new Set<string>([
  STUDIO_TOOL_NAMES.appoint,
  STUDIO_TOOL_NAMES.setMemberWorkspace,
  STUDIO_TOOL_NAMES.setPostTier,
  STUDIO_TOOL_NAMES.updatePost
])
const roomTools = new Set<string>([
  STUDIO_TOOL_NAMES.sendMessage,
  STUDIO_TOOL_NAMES.readDiscussionReport,
  STUDIO_TOOL_NAMES.approveDiscussionReport
])
const globalTools = new Set<string>([
  STUDIO_TOOL_NAMES.createDepartment,
  STUDIO_TOOL_NAMES.staffingOverview,
  STUDIO_TOOL_NAMES.proposeStaffing,
  STUDIO_TOOL_NAMES.submitProposal
])
const grantTools = new Set<string>([
  STUDIO_TOOL_NAMES.createReviewTask,
  STUDIO_TOOL_NAMES.workflowDispatchRound,
  STUDIO_TOOL_NAMES.workflowDeliver
])
type StudioToolProjectSources = {
  caller?: { agentId: string; roomId: string | null }
  approval?: (roomId: string, attentionId: string) => string | null
  grant?: (grantId: string) => string | null
  contract?: (contractId: string) => string | null
}
const lookup = z
  .object({
    ticketId: z.string().optional(),
    roomId: z.string().optional(),
    attentionId: z.string().optional(),
    department: z.string().optional(),
    unitId: z.string().optional(),
    agentId: z.string().optional(),
    projectId: z.string().nullable().optional(),
    roleId: z.string().optional(),
    automationId: z.string().optional(),
    grantId: z.string().optional(),
    contractId: z.string().optional()
  })
  .loose()

export function studioToolHasResourceProject(tool: string): boolean {
  return (
    approvalTools.has(tool) ||
    ticketTools.has(tool) ||
    grantTools.has(tool) ||
    tool === STUDIO_TOOL_NAMES.runWorkflow ||
    tool === STUDIO_TOOL_NAMES.getReviewTask ||
    tool === STUDIO_TOOL_NAMES.reviewMemberTask ||
    tool === STUDIO_TOOL_NAMES.messageMemberTask ||
    globalTools.has(tool) ||
    roleTools.has(tool) ||
    tool === STUDIO_TOOL_NAMES.assignTicket ||
    tool === STUDIO_TOOL_NAMES.createPost ||
    tool === STUDIO_TOOL_NAMES.requestHire ||
    roomTools.has(tool)
  )
}

export function studioToolProjectResolver(
  tool: string,
  defaultProjectId: string | null,
  organization: StudioOrganizationReader,
  tickets: () => readonly Pick<StudioTicket, 'ticketId' | 'projectId'>[],
  resourceProjects?: StudioToolProjectSources
): (args: unknown) => string | null {
  return (args) =>
    studioToolProject({
      tool,
      arguments: args,
      defaultProjectId,
      organization: organization(),
      tickets: tickets(),
      workflowProject: (id) => studioWorkflowRunner()?.projectFor?.(id) ?? null,
      resourceProjects
    })
}

/** Arguments select a resource; only the original resource catalog supplies its project. */
export function studioToolProject(input: {
  tool: string
  arguments: unknown
  defaultProjectId: string | null
  organization: Pick<StudioOrganizationSnapshot, 'roles' | 'organizationUnits'> &
    Partial<Pick<StudioOrganizationSnapshot, 'agents'>>
  tickets: readonly Pick<StudioTicket, 'ticketId' | 'projectId'>[]
  workflowProject?: (automationId: string) => string | null
  resourceProjects?: StudioToolProjectSources
}): string | null {
  if (!studioToolHasResourceProject(input.tool)) {
    return input.defaultProjectId
  }
  if (globalTools.has(input.tool)) {
    return null
  }
  if (input.tool === STUDIO_TOOL_NAMES.requestHire) {
    const caller = input.resourceProjects?.caller
    const actor = input.organization.agents?.find(
      (agent) => agent.agentId === caller?.agentId && !agent.disabled
    )
    const units = input.organization.organizationUnits.filter(
      (unit) =>
        unit.kind === 'department' &&
        !!caller?.roomId &&
        unit.roomId === caller.roomId &&
        actor?.assignments.some(
          (assignment) =>
            assignment.roleIds.includes(unit.leadRoleId ?? '') &&
            (assignment.projectId === null || assignment.projectId === (unit.projectId ?? null))
        )
    )
    return units.length === 1 ? (units[0]?.projectId ?? null) : null
  }
  const parsed = lookup.safeParse(input.arguments)
  if (!parsed.success) {
    return null
  }
  const args = parsed.data
  if (approvalTools.has(input.tool)) {
    return args.roomId && args.attentionId
      ? (input.resourceProjects?.approval?.(args.roomId, args.attentionId) ?? null)
      : null
  }
  if (input.tool === STUDIO_TOOL_NAMES.runWorkflow) {
    return args.automationId ? (input.workflowProject?.(args.automationId) ?? null) : null
  }
  if (input.tool === STUDIO_TOOL_NAMES.createReviewTask && args.ticketId) {
    return input.tickets.find((ticket) => ticket.ticketId === args.ticketId)?.projectId ?? null
  }
  if (grantTools.has(input.tool)) {
    return args.grantId ? (input.resourceProjects?.grant?.(args.grantId) ?? null) : null
  }
  if (
    input.tool === STUDIO_TOOL_NAMES.getReviewTask ||
    input.tool === STUDIO_TOOL_NAMES.reviewMemberTask ||
    input.tool === STUDIO_TOOL_NAMES.messageMemberTask
  ) {
    return args.contractId ? (input.resourceProjects?.contract?.(args.contractId) ?? null) : null
  }
  if (input.tool === STUDIO_TOOL_NAMES.appoint) {
    return args.projectId ?? null
  }
  if (input.tool === STUDIO_TOOL_NAMES.setPostTier) {
    const target = input.organization.agents?.find((agent) => agent.agentId === args.agentId)
    const projects = new Set(target?.assignments.map((entry) => entry.projectId))
    return projects.size === 1 ? (projects.values().next().value ?? null) : null
  }
  if (roomTools.has(input.tool)) {
    const room = z.object({ roomId: z.string() }).loose().safeParse(input.arguments)
    const units = room.success
      ? input.organization.organizationUnits.filter((unit) => unit.roomId === room.data.roomId)
      : []
    const projects = new Set(units.flatMap((unit) => (unit.projectId ? [unit.projectId] : [])))
    return projects.size === 1 ? (projects.values().next().value ?? null) : null
  }
  if (ticketTools.has(input.tool)) {
    return input.tickets.find((ticket) => ticket.ticketId === args.ticketId)?.projectId ?? null
  }
  const units = input.organization.organizationUnits
  if (input.tool === STUDIO_TOOL_NAMES.assignTicket) {
    const matched = units.filter(
      (unit) => unit.kind === 'department' && unit.name === args.department
    )
    return matched.length === 1 ? (matched[0].projectId ?? null) : null
  }
  const unitId = roleTools.has(input.tool)
    ? input.organization.roles.find((role) => role.id === args.roleId)?.organizationUnitId
    : args.unitId
  return units.find((unit) => unit.id === unitId)?.projectId ?? null
}
