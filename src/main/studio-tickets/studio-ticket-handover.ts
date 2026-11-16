import type { StudioOrganizationReader } from '../../shared/studio-organization-read'
import type { StudioTicket } from '../../shared/studio-ticket'
import type { StudioTicketStore } from '../collaboration-kernel/studio-ticket-store'
import { ticketDispatchText } from './studio-ticket-text'

type Dependencies = {
  store: Pick<StudioTicketStore, 'list' | 'update'>
  organization: StudioOrganizationReader
  stamp(): string
  post(roomId: string, agentId: string, ticket: StudioTicket, step: string, body: string): void
}

/**
 * A post changes hands: the unfinished tickets its previous holder led move to the new holder.
 * Why: dispatch freezes the lead in the ticket, so seating someone new would leave the work
 * addressed to a holder who no longer has the post. Delivered and accepted tickets stay as they
 * were; the requester still reviews them. Returns the ids that moved.
 */
export function handOverTicketLeads(
  deps: Dependencies,
  input: { roleId: string; fromAgentId: string; toAgentId: string }
): string[] {
  const units = deps.organization().organizationUnits
  const moved: string[] = []
  for (const ticket of deps.store.list()) {
    const dispatch = ticket.dispatch
    if (
      !dispatch ||
      dispatch.leadAgentId !== input.fromAgentId ||
      (ticket.status !== 'open' && ticket.status !== 'escalated')
    ) {
      continue
    }
    const roleId =
      ticket.assignee?.roleId ?? units.find((unit) => unit.id === ticket.unitId)?.leadRoleId
    if (roleId !== input.roleId) {
      continue
    }
    const next = deps.store.update(ticket.ticketId, (current) =>
      current.dispatch?.leadAgentId === input.fromAgentId
        ? {
            ...current,
            dispatch: { ...current.dispatch, leadAgentId: input.toAgentId },
            updatedAt: deps.stamp()
          }
        : current
    )
    moved.push(next.ticketId)
    if (next.execution?.mode !== 'workflow') {
      deps.post(
        dispatch.roomId,
        input.toAgentId,
        next,
        `handover-${input.toAgentId}`,
        `岗位移交：本工单由上一位负责人移交给你，请接手继续。\n${ticketDispatchText(next)}`
      )
    }
  }
  return moved
}
