import { z } from 'zod'
import type { StudioTicket } from '../../shared/studio-ticket'

/** The part of the organization snapshot that names who holds the top group's lead post. */
type ChiefLookup = {
  organizationUnits: { kind: string; parentId: string | null; leadRoleId?: string | null }[]
  roles: { id: string; holders?: { agentId: string }[] }[]
}

type ViewedTicket = {
  kind: string
  requester: { kind: string; agentId?: string }
  dispatch?: { leadAgentId?: string } | null
}

/** True when the Agent holds the top group's lead post, the 总管. */
export function isChiefAgent(snapshot: ChiefLookup, agentId: string): boolean {
  const root = snapshot.organizationUnits.find(
    (unit) => unit.kind === 'group' && unit.parentId === null
  )
  const lead = root?.leadRoleId
    ? snapshot.roles.find((role) => role.id === root.leadRoleId)
    : undefined
  return !!lead?.holders?.some((holder) => holder.agentId === agentId)
}

/**
 * The tickets a 总管 can read. Routine runs name the operator as requester, so the work-owner
 * filter never shows them; the 总管 reads them to compile reports without being woken by each one.
 */
export function chiefTicketView<T extends ViewedTicket>(
  tickets: T[],
  snapshot: ChiefLookup,
  agentId: string
): T[] {
  const chief = isChiefAgent(snapshot, agentId)
  return tickets.filter(
    (ticket) =>
      (ticket.requester.kind === 'agent' && ticket.requester.agentId === agentId) ||
      ticket.dispatch?.leadAgentId === agentId ||
      (chief && ticket.kind === 'routine')
  )
}

const ticketIdArgument = z.object({ ticketId: z.string() }).loose()

/** Deliver/review in the ticket Room; other actions use the actor’s current home Room. */
export function studioTicketActionRoom(
  tickets: StudioTicket[],
  agentId: string,
  tool: string,
  args: unknown,
  homeRoom: () => string | null
): string | null {
  const parsed = ticketIdArgument.safeParse(args)
  const ticket = parsed.success
    ? tickets.find((entry) => entry.ticketId === parsed.data.ticketId)
    : undefined
  if (tool === 'studio_deliver_ticket' && ticket?.dispatch?.leadAgentId === agentId) {
    return ticket.dispatch.roomId
  }
  if (
    tool === 'studio_review_ticket' &&
    ticket?.requester.kind === 'agent' &&
    ticket.requester.agentId === agentId
  ) {
    return ticket.requester.roomId
  }
  return homeRoom()
}
