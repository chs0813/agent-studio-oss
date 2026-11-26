import { hireRuleExceptionLine } from '../../shared/studio-hire-request'
import { createHash } from 'node:crypto'
import { StudioTicketSchema, type StudioTicket } from '../../shared/studio-ticket'
import { StudioTicketApprovalActionSchema } from '../../shared/studio-ticket-approval-action'
import type { StudioApprovalDependencies } from '../studio-messaging/studio-approval-dependencies'
import { studioApprovalRequestId } from '../studio-messaging/studio-approval-attention'

export function ticketApprovalRequest(input: StudioTicket, deps: StudioApprovalDependencies) {
  const current = deps.ticketApprovalSource?.(input.ticketId) ?? null
  const source = ticketApprovalSource(input, current)
  const key = `ticket-approval:${source.action.ticketId}:${source.action.sourceHash}`
  if (
    current?.status !== 'open' &&
    !deps.repository.getEventById(source.roomId, studioApprovalRequestId(key))
  ) {
    throw new Error('studio_ticket_approval_already_completed')
  }
  return [
    source.agentId,
    source.roomId,
    { category: 'irreversible', title: source.title, detail: source.detail },
    key,
    { ticket: source }
  ] as const
}

/** Execution/status receipts do not alter the original request's identity. */
export function ticketApprovalSourceHash(input: StudioTicket): string {
  const source = StudioTicketSchema.parse(input)
  return createHash('sha256')
    .update(
      JSON.stringify({
        ticketId: source.ticketId,
        kind: source.kind,
        title: source.title,
        goal: source.goal,
        acceptance: source.acceptance,
        projectId: source.projectId,
        unitId: source.unitId,
        department: source.department,
        requester: source.requester,
        source: source.source,
        dispatch: source.dispatch,
        hire: source.hire,
        staffing: source.staffing,
        ruleException: source.ruleException,
        approvalOwner: source.approvalOwner
      })
    )
    .digest('hex')
}

export function ticketApprovalSource(input: StudioTicket, current: StudioTicket | null) {
  if (
    !current ||
    JSON.stringify(StudioTicketSchema.parse(input)) !== JSON.stringify(current) ||
    current.requester.kind !== 'agent' ||
    !current.dispatch
  ) {
    throw new Error('studio_ticket_approval_source_invalid')
  }
  if (current.approvalOwner !== 'wp16') {
    throw new Error('studio_ticket_original_execution_review_required')
  }
  const action = StudioTicketApprovalActionSchema.parse({
    schemaVersion: 1,
    ticketId: current.ticketId,
    kind: current.kind,
    sourceHash: ticketApprovalSourceHash(current)
  })
  if (
    (action.kind === 'hire' && !current.hire) ||
    (action.kind === 'staffing' && !current.staffing) ||
    (action.kind === 'proposal' && !current.ruleException)
  ) {
    throw new Error('studio_ticket_approval_source_invalid')
  }
  return {
    action,
    agentId: current.requester.agentId,
    roomId: current.requester.roomId,
    projectId: current.projectId,
    /** A hire filed in the requester's own Room has no reviewer of its own: the user decides. */
    legacyApproverId:
      current.dispatch.leadAgentId === current.requester.agentId
        ? undefined
        : current.dispatch.leadAgentId,
    /** Set by Studio when the hire was filed (new system, permission, spend or the 总管 itself). */
    operatorOnly:
      !!current.ruleException ||
      !!current.hire?.ruleException ||
      current.hire?.escalation?.toUser === true,
    title: current.title,
    detail: [
      `申请摘要：${current.goal.slice(0, 240)}`,
      hireRuleExceptionLine(current.hire ?? { ruleException: current.ruleException }),
      `原工单：${current.ticketId}。完整参数保留在原工单记录中，审批前须读取原记录。`
    ]
      .filter(Boolean)
      .join('\n')
  }
}
