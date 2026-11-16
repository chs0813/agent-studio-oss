import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import type { StudioAgentActivity } from '../../shared/studio-agent-activity'
import type {
  StudioDashboardActivity,
  StudioDashboardTicket,
  StudioTicketActivity
} from '../../shared/studio-ops-dashboard'
import type { StudioTicket } from '../../shared/studio-ticket'
import { aggregateStudioAgentActivity } from './studio-agent-activity'

export function projectDashboardActivity(
  candidates: readonly StudioAgentActivity[],
  agents: readonly ManagedAgentInstance[]
): {
  running: StudioDashboardActivity[]
  blocked: StudioDashboardActivity[]
} {
  const byId = new Map(agents.map((agent) => [agent.id, agent]))
  const describe = (activity: StudioAgentActivity): StudioDashboardActivity => ({
    ...activity,
    agentName: byId.get(activity.agentId)?.displayName ?? activity.agentId,
    system: byId.get(activity.agentId)?.system ?? '',
    model: activity.model ?? null
  })
  const oldestFirst = (left: StudioAgentActivity, right: StudioAgentActivity) =>
    Date.parse(left.since) - Date.parse(right.since) || left.agentId.localeCompare(right.agentId)
  return {
    running: aggregateStudioAgentActivity(candidates)
      .filter((activity) => activity.state === 'working')
      .sort(oldestFirst)
      .map(describe),
    blocked: candidates
      .filter((activity) => ['attention', 'queued', 'unverifiable'].includes(activity.state))
      .sort(oldestFirst)
      .map(describe)
  }
}

const ticketOrder: Record<StudioTicket['status'], number> = {
  escalated: 0,
  waiting: 1,
  open: 2,
  delivered: 3,
  accepted: 4
}

export function projectDashboardTickets(input: {
  tickets: readonly StudioTicket[]
  activity: readonly StudioTicketActivity[]
  agents?: readonly Pick<ManagedAgentInstance, 'id' | 'displayName'>[]
  staleHours: number
  now: number
}): StudioDashboardTicket[] {
  const activityByTicket = new Map(input.activity.map((event) => [event.ticketId, event]))
  const agentNames = new Map(input.agents?.map((agent) => [agent.id, agent.displayName]))
  return input.tickets
    .map((ticket): StudioDashboardTicket => {
      const lastActivity = activityByTicket.get(ticket.ticketId) ?? null
      const at = Date.parse(lastActivity?.at ?? ticket.updatedAt)
      const deadline =
        ticket.status === 'open' && ticket.dispatch && Number.isFinite(at)
          ? at + input.staleHours * 3_600_000
          : null
      return {
        ticket,
        lastActivity,
        leadName: ticket.dispatch ? (agentNames.get(ticket.dispatch.leadAgentId) ?? null) : null,
        staleAt: deadline === null ? null : new Date(deadline).toISOString(),
        stalled: deadline !== null && input.now >= deadline
      }
    })
    .sort(
      (left, right) =>
        Number(right.stalled) - Number(left.stalled) ||
        ticketOrder[left.ticket.status] - ticketOrder[right.ticket.status] ||
        left.ticket.department.localeCompare(right.ticket.department) ||
        Date.parse(left.lastActivity?.at ?? left.ticket.createdAt) -
          Date.parse(right.lastActivity?.at ?? right.ticket.createdAt) ||
        left.ticket.ticketId.localeCompare(right.ticket.ticketId)
    )
}
