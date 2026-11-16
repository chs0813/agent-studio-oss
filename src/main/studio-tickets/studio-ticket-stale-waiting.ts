import type { StudioTicket } from '../../shared/studio-ticket'
import type { StudioTicketStore } from '../collaboration-kernel/studio-ticket-store'

/** A ticket to a department that still does not exist after this long goes back to its requester. */
export const MISSING_DEPARTMENT_GRACE_MS = 24 * 60 * 60 * 1000

export type StaleWaitingDeps = {
  store: StudioTicketStore
  now: () => Date
  stamp: () => string
  post: (roomId: string, agentId: string, ticket: StudioTicket, step: string, body: string) => void
}

function ticketMissingDepartmentText(ticket: StudioTicket): string {
  return [
    `工单无人接收，已退回：${ticket.title}`,
    `目标部门「${ticket.department}」超过一天仍不存在，没有人能处理它。`,
    '[已上报用户：可以建立该部门，或在待处理里结束这张工单；在那之前不要重复提交]'
  ].join('\n')
}

/**
 * Ends the endless wait of a ticket whose department was never created: it is escalated to
 * the operator, who can set the department up or close it, and its requester is told once.
 * Tickets with any other waiting reason are left alone, since those clear on their own once
 * the Room or lead exists.
 */
export function expireMissingDepartment(
  deps: StaleWaitingDeps,
  ticket: StudioTicket
): StudioTicket {
  if (
    ticket.status !== 'waiting' ||
    ticket.waitingReason !== 'department_missing' ||
    deps.now().getTime() - Date.parse(ticket.createdAt) < MISSING_DEPARTMENT_GRACE_MS
  ) {
    return ticket
  }
  const next = deps.store.update(ticket.ticketId, (current) =>
    current.status === 'waiting' && current.waitingReason === 'department_missing'
      ? { ...current, status: 'escalated', waitingReason: null, updatedAt: deps.stamp() }
      : current
  )
  if (next.status === 'escalated' && ticket.requester.kind === 'agent') {
    const { roomId, agentId } = ticket.requester
    deps.post(roomId, agentId, next, 'department-missing', ticketMissingDepartmentText(next))
  }
  return next
}
