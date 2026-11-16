import type { StudioTicketListItem } from '../../shared/studio-ticket-dispatch-issue'
import {
  resolveStudioOrganizationRole,
  type StudioOrganizationSnapshot
} from '../../shared/studio-organization-read'

/**
 * A ticket keeps the lead it was dispatched to. When the department's post has since changed
 * hands, flag the unfinished ones so the list says "original owner" instead of implying the
 * current holder is working on it. Nothing is stored; the post is read each time.
 */
export function withLeadChange(
  tickets: StudioTicketListItem[],
  organization: StudioOrganizationSnapshot
): StudioTicketListItem[] {
  return tickets.map((ticket) => {
    if (!ticket.dispatch || ticket.status === 'accepted') {
      return ticket
    }
    const unit = organization.organizationUnits.find((entry) => entry.name === ticket.department)
    if (!unit?.leadRoleId) {
      return ticket
    }
    const current = resolveStudioOrganizationRole(organization, {
      roleId: unit.leadRoleId,
      projectId: unit.projectId ?? null
    })
    return current.ok && current.agentId !== ticket.dispatch.leadAgentId
      ? { ...ticket, leadChanged: true }
      : ticket
  })
}
