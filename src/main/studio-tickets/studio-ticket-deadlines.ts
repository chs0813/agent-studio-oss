import type { StudioTicket } from '../../shared/studio-ticket'
import { resolveStudioOrganizationRole } from '../../shared/studio-organization-read'
import type { AutomationInspectionTicks } from '../automations/automation-inspection-ticks'
import type { StudioTicketService } from './studio-ticket-service'
import { readStudioTicketDispatchTarget } from './studio-ticket-dispatch'
import { readRoutineTicketRequester } from './studio-ticket-routine'
import { StudioTicketDeadlineDigest } from './studio-ticket-deadline-digest'

const HOUR = 3_600_000
export const STUDIO_TICKET_STALLED_AFTER = 48 * HOUR
const AUTO_ACCEPT_AFTER = 72 * HOUR
type Dependencies = ConstructorParameters<typeof StudioTicketService>[0]

/**
 * One reminder per stall, merged per recipient (2026-11-09 backlog review).
 *
 * A ticket without progress for 48h reminds the person who does the work once; a delivered
 * ticket reminds its reviewer once; a ticket whose holder is gone asks the superior once. The
 * step id carries the ticket's `updatedAt`, so a ticket is reminded again only after real progress
 * stalled again. All reminders for one recipient in one pass share a single wake
 * (studio-ticket-deadline-digest.ts). Why: the former 24h/48h/72h ladder also escalated to the
 * chief and woke managers repeatedly for the same ticket. Auto-reviewed routine reports are
 * accepted at 72h without any reminder.
 */
export function inspectStudioTicketDeadlines(
  deps: Dependencies,
  service: StudioTicketService,
  now: number
): void {
  const snapshot = deps.organization()
  const target = (ticket: Pick<StudioTicket, 'unitId' | 'department' | 'projectId' | 'assignee'>) =>
    readStudioTicketDispatchTarget(deps, ticket)
  const digest = new StudioTicketDeadlineDigest(deps, service)
  for (const ticket of deps.store.list()) {
    if (!['waiting', 'open', 'delivered'].includes(ticket.status)) {
      continue
    }
    const age = now - Date.parse(ticket.updatedAt)
    const notify = (phase: string, recipient: StudioTicket['requester'], text: string) => {
      const roomId =
        recipient.kind === 'agent'
          ? recipient.roomId
          : (ticket.dispatch?.roomId ??
            target(ticket).roomId ??
            (ticket.requester.kind === 'agent' ? ticket.requester.roomId : null))
      if (!roomId || deps.rooms.getRoom(roomId)?.status !== 'active') {
        return false
      }
      const agentId = recipient.kind === 'agent' ? recipient.agentId : null
      if (
        agentId &&
        !deps.rooms.listMembers(roomId).some((m) => m.agentId === agentId && m.status === 'active')
      ) {
        return false
      }
      digest.record(
        roomId,
        agentId,
        ticket,
        `deadline-${phase}-${ticket.updatedAt}-${roomId}-${agentId ?? 'operator'}`,
        text,
        `【工单期限｜${ticket.title}｜${ticket.ticketId}】\n${text}\n目标：${ticket.goal.slice(0, 4000)}\n验收：${ticket.acceptance.slice(0, 4000)}${ticket.report ? `\n交付摘要：${ticket.report.slice(0, 1200)}` : ''}`
      )
      return true
    }
    if (ticket.status === 'delivered') {
      const autoReview = ticket.routine?.review === 'auto' && ticket.approvalOwner !== 'wp16'
      if (autoReview && age >= AUTO_ACCEPT_AFTER) {
        service.review(
          { kind: 'operator' },
          {
            ticketId: ticket.ticketId,
            verdict: 'accept',
            note: '按已配置的自动验收规则，交付超过 72 小时自动验收。'
          }
        )
      } else if (!autoReview && age >= STUDIO_TICKET_STALLED_AFTER) {
        notify('review', ticket.requester, '交付已超过 48 小时未验收，请验收或退回。')
      }
      continue
    }
    const destination = target(ticket)
    const roleId = ticket.assignee?.roleId ?? destination.unit?.leadRoleId
    const holder = roleId
      ? resolveStudioOrganizationRole(snapshot, {
          roleId,
          projectId: ticket.projectId ?? destination.unit?.projectId ?? null
        })
      : null
    const previous =
      ticket.dispatch && snapshot.agents.find((a) => a.agentId === ticket.dispatch?.leadAgentId)
    if (
      destination.unit &&
      (!holder?.ok || (ticket.dispatch && (!previous || previous.disabled)))
    ) {
      try {
        notify(
          'reassign',
          readRoutineTicketRequester(snapshot, deps.rooms, destination.unit.id, {
            roleId: roleId ?? undefined,
            projectId: ticket.projectId
          }),
          '负责岗位空缺或原负责人已禁用，请重新指派原工单；本通知不重复执行任务。'
        )
      } catch {
        notify(
          'reassign-unavailable',
          { kind: 'operator' },
          '负责岗位不可用，且上级岗位暂时无法收件。请恢复组织/群配置并重新指派原工单。'
        )
      }
      continue
    }
    if (service.isQuotaPaused(ticket) || age < STUDIO_TICKET_STALLED_AFTER) {
      continue
    }
    const text = '超过 48 小时没有工单进展，请在原工单继续并汇报，或说明卡在哪里。'
    const worker =
      destination.roomId && destination.leadAgentId
        ? { kind: 'agent' as const, roomId: destination.roomId, agentId: destination.leadAgentId }
        : null
    const reached =
      (worker && notify('stalled', worker, text)) ||
      (ticket.requester.kind === 'agent' && notify('stalled', ticket.requester, text))
    if (!reached) {
      notify('stalled', { kind: 'operator' }, text)
    }
  }
  digest.send()
}

export function startStudioTicketDeadlineInspection(
  ticks: AutomationInspectionTicks,
  tickets: Pick<StudioTicketService, 'inspectDeadlines' | 'feedback'>
): () => void {
  const inspect = () => {
    tickets.inspectDeadlines()
    tickets.feedback?.reconcile()
  }
  const stop = ticks.subscribeTick(inspect)
  inspect()
  return stop
}
