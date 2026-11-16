import type { StudioTicket } from '../../shared/studio-ticket'
import {
  resolveStudioOrganizationRole,
  type StudioOrganizationSnapshot
} from '../../shared/studio-organization-read'

/**
 * The appointment and the open ticket authorize departmental dispatch, not a global grant.
 * Withdrawing a leftover task only stops work, so the lead may still do it once the ticket closed.
 */
export function assertTicketTaskLead(input: {
  ticket: StudioTicket | null
  organization: StudioOrganizationSnapshot
  callerAgentId: string
  allowClosedTicket?: boolean
}) {
  const { ticket, organization, callerAgentId } = input
  if (!ticket || ticket.kind !== 'work' || (ticket.status !== 'open' && !input.allowClosedTicket)) {
    throw new Error('studio_task_ticket_closed')
  }
  const unit = organization.organizationUnits.find((entry) => entry.id === ticket.unitId)
  if (!unit) {
    throw new Error('studio_task_department_unavailable')
  }
  const projectId = ticket.projectId
  const caller = organization.agents.find(
    (entry) => entry.agentId === callerAgentId && !entry.disabled
  )
  const lead =
    unit?.leadRoleId &&
    resolveStudioOrganizationRole(organization, {
      roleId: unit.leadRoleId,
      projectId
    })
  if (
    !caller ||
    (ticket.dispatch?.leadAgentId !== callerAgentId &&
      !(lead && lead.ok && lead.agentId === callerAgentId))
  ) {
    throw new Error('studio_task_lead_required')
  }
  return { ticket, unitId: unit!.id, projectId }
}

export function admitTicketMemberTask(input: {
  ticket: StudioTicket | null
  organization: StudioOrganizationSnapshot
  callerAgentId: string
  executorRoleId: string
  reviewerRoleId?: string
}) {
  const { ticket, unitId, projectId } = assertTicketTaskLead(input)
  const { organization, callerAgentId } = input
  function resolve(roleId: string) {
    const role = organization.roles.find((entry) => entry.id === roleId)
    if (role?.organizationUnitId !== unitId) {
      throw new Error('studio_task_outside_department')
    }
    const result = resolveStudioOrganizationRole(organization, { roleId, projectId })
    if (!result.ok) {
      throw new Error(`studio_task_${result.reason}`)
    }
    return result.agentId
  }
  const executorAgentId = resolve(input.executorRoleId)
  const reviewerAgentId = input.reviewerRoleId ? resolve(input.reviewerRoleId) : callerAgentId
  if (
    executorAgentId === callerAgentId ||
    (input.reviewerRoleId &&
      (reviewerAgentId === callerAgentId || reviewerAgentId === executorAgentId))
  ) {
    throw new Error('studio_task_roles_must_be_distinct')
  }
  if (
    input.reviewerRoleId &&
    organization.agents.find((entry) => entry.agentId === executorAgentId)?.system ===
      organization.agents.find((entry) => entry.agentId === reviewerAgentId)?.system
  ) {
    throw new Error('studio_task_cross_system_reviewer_required')
  }
  return { ticket, unitId, executorAgentId, reviewerAgentId }
}
