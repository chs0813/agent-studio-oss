import { HireDecisionSchema, type StudioTicket } from '../../shared/studio-ticket'
import type { RoomV2Event } from '../../shared/room-v2-types'
import type { TicketCaller } from './studio-ticket-service'
import type { StudioTicketRequestDependencies } from './studio-ticket-requests'
import { ticketApprovalActorLabel } from './studio-ticket-approval-decision'
import { hiredAgentMismatches } from './studio-hire-readback'

type Agent = Extract<TicketCaller, { kind: 'agent' }>
/** Owns the original hiring operation promises; approval routing does not create another executor. */
export class StudioHiringDecisions {
  private readonly hiring = new Map<string, Promise<StudioTicket>>()
  private readonly now: () => Date
  get activeCount(): number {
    return this.hiring.size
  }
  constructor(
    private readonly deps: Pick<
      StudioTicketRequestDependencies,
      'store' | 'tickets' | 'organization' | 'hire' | 'now'
    >
  ) {
    this.now = deps.now ?? (() => new Date())
  }

  decideHire(caller: Agent, input: unknown): Promise<StudioTicket> {
    const decision = HireDecisionSchema.parse(input)
    const current = this.deps.store.get(decision.ticketId)
    if (current?.approvalOwner === 'wp16') {
      throw new Error('studio_ticket_approval_owner_unavailable')
    }
    if (
      current?.kind !== 'hire' ||
      current.status !== 'open' ||
      current.dispatch?.roomId !== caller.roomId ||
      current.dispatch.leadAgentId !== caller.agentId
    ) {
      throw new Error('studio_hire_decision_denied')
    }
    return this.start(current, decision)
  }

  decideApproved(
    current: StudioTicket,
    decision: ReturnType<typeof HireDecisionSchema.parse>,
    actor: RoomV2Event['actor']
  ): Promise<StudioTicket> {
    if (current.kind !== 'hire' || current.status !== 'open') {
      throw new Error('studio_hire_decision_denied')
    }
    return this.start(current, decision, actor)
  }

  private start(
    current: StudioTicket,
    decision: ReturnType<typeof HireDecisionSchema.parse>,
    actor?: RoomV2Event['actor']
  ): Promise<StudioTicket> {
    if (current.hire?.ruleException && actor?.kind !== 'operator') {
      throw new Error('studio_hire_rule_exception_requires_user_approval')
    }
    if (this.hiring.has(current.ticketId)) {
      throw new Error('studio_hire_decision_in_progress')
    }
    const operation = this.performHire(current, decision, actor)
    this.hiring.set(current.ticketId, operation)
    void operation.finally(() => this.hiring.delete(current.ticketId)).catch(() => undefined)
    return operation
  }

  private async performHire(
    current: StudioTicket,
    decision: ReturnType<typeof HireDecisionSchema.parse>,
    actor?: RoomV2Event['actor']
  ): Promise<StudioTicket> {
    const hired = decision.approve ? await this.deps.hire(current) : null
    const mismatches =
      hired && current.hire
        ? hiredAgentMismatches(this.deps.organization(), current.hire, hired.agentId)
        : []
    const readback = hired
      ? mismatches.length
        ? `\n读回校验不一致（请核对并修正）：${mismatches.join('；')}`
        : '\n读回校验：系统、档位、岗位与申请一致。'
      : ''
    const ticket = this.deps.store.update(current.ticketId, (latest) => ({
      ...latest,
      status: 'accepted',
      report: hired
        ? `已招聘：${hired.displayName}${readback}`
        : `未批准：${decision.note || '无说明'}`,
      reviewNote: decision.note || null,
      updatedAt: this.now().toISOString()
    }))
    const decider = ticketApprovalActorLabel(
      actor,
      (id) => this.deps.organization().agents.find((entry) => entry.agentId === id)?.displayName
    )
    if (ticket.requester.kind === 'agent') {
      this.deps.tickets.post(
        ticket.requester.roomId,
        ticket.requester.agentId,
        ticket,
        'hire-decided',
        hired
          ? `${decider}批准了招聘：${hired.displayName} 已加入本部门和部门群聊。${decision.note}${readback}`
          : `${decider}没有批准招聘「${ticket.hire?.postName ?? ''}」：${decision.note || '无说明'}`
      )
    }
    return ticket
  }
}
