import { z } from 'zod'
import type { StudioTicket } from '../../shared/studio-ticket'
import type { StudioTicketStore } from '../collaboration-kernel/studio-ticket-store'
import { studioTicketEventId } from './studio-ticket-event-identity'
import { ticketDispatchText } from './studio-ticket-text'

export const TicketReassignSchema = z
  .object({ ticketId: z.string().min(1), department: z.string().trim().min(1).max(80) })
  .strict()

type Dependencies = {
  store: Pick<StudioTicketStore, 'get' | 'update'>
  target: (ticket: Pick<StudioTicket, 'unitId' | 'department' | 'assignee' | 'projectId'>) => {
    unit?: { id: string; name: string; function?: string | null; projectId?: string | null }
    roomId: string | null
    leadAgentId: string | null
    waitingReason: StudioTicket['waitingReason']
  }
  stamp(): string
  post(roomId: string, agentId: string, ticket: StudioTicket, step: string, body: string): void
}

/**
 * The operator moves an unfinished ticket to another department: it is addressed to that
 * department's lead in its Room, and the previous lead is told it is no longer theirs. Why a
 * distinct event per target: dispatch events are keyed by ticket and step, so reusing the
 * original step would collide with the message already written in the first Room.
 */
export function reassignStudioTicket(deps: Dependencies, input: unknown): StudioTicket {
  const request = TicketReassignSchema.parse(input)
  const before = deps.store.get(request.ticketId)
  if (!before) {
    throw new Error('studio_ticket_not_found')
  }
  if (
    before.kind !== 'work' ||
    before.approvalOwner ||
    before.execution?.mode === 'workflow' ||
    before.projectRef ||
    (before.status !== 'open' && before.status !== 'waiting')
  ) {
    throw new Error('studio_ticket_reassign_not_allowed')
  }
  const oldUnit = deps.target(before).unit
  const target = deps.target({
    unitId: null,
    department: request.department,
    assignee: undefined,
    projectId: null
  })
  if (!target.unit || target.unit.function === 'think_tank') {
    throw new Error('studio_ticket_reassign_department_missing')
  }
  if (target.unit.id === before.unitId) {
    throw new Error('studio_ticket_reassign_same_department')
  }
  if (!target.roomId || !target.leadAgentId) {
    throw new Error(`studio_ticket_reassign_target_unavailable: ${target.waitingReason}`)
  }
  const { unit, roomId, leadAgentId } = target
  const step = `reassigned-${unit.id}`
  const previous = before.dispatch
  const next = deps.store.update(before.ticketId, (current) => {
    if (current.status !== 'open' && current.status !== 'waiting') {
      throw new Error('studio_ticket_reassign_not_allowed')
    }
    // A project the old department lent the ticket does not follow it to the new one.
    const inherited = !!oldUnit?.projectId && current.projectId === oldUnit.projectId
    return {
      ...current,
      department: unit.name,
      unitId: unit.id,
      assignee: undefined,
      projectId: inherited || !current.projectId ? (unit.projectId ?? null) : current.projectId,
      status: 'open',
      waitingReason: null,
      dispatch: { roomId, eventId: studioTicketEventId(current.ticketId, step), leadAgentId },
      updatedAt: deps.stamp()
    }
  })
  deps.post(
    roomId,
    leadAgentId,
    next,
    step,
    `转交：本工单由「${before.department}」转交给你们部门。\n${ticketDispatchText(next)}`
  )
  if (previous) {
    deps.post(
      previous.roomId,
      previous.leadAgentId,
      next,
      `transferred-${unit.id}`,
      `工单「${next.title}」已转交给「${unit.name}」，请不要再处理，也不用交付。`
    )
  }
  return next
}
