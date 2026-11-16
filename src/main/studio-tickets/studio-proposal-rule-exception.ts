import type { StudioTicket } from '../../shared/studio-ticket'
import type { RoomV2Event } from '../../shared/room-v2-types'
import { approvedTicketDecision } from './studio-ticket-approval-decision'
import type { StudioTicketRequestDependencies } from './studio-ticket-requests'

export function postProposal(
  deps: Pick<StudioTicketRequestDependencies, 'tickets'>,
  ticket: StudioTicket,
  proposer: string
) {
  if (!ticket.dispatch) {
    throw new Error('studio_proposal_dispatch_missing')
  }
  deps.tickets.post(
    ticket.dispatch.roomId,
    ticket.dispatch.leadAgentId,
    ticket,
    'proposal',
    [
      `${proposer}提交了商机提案：${ticket.title}`,
      ticket.goal,
      `验证成功的标准：${ticket.acceptance}`,
      `[请评估这个机会是否值得做、风险在哪里、怎样以最小投入验证；需要时可征询智囊团意见，智囊团不是审批方。新业务须用 studio_request_approval 报用户批准。结论用 studio_deliver_ticket 交回（ticketId: ${ticket.ticketId}）]`
    ].join('\n')
  )
}
export function decideProposalException(
  deps: StudioTicketRequestDependencies,
  ticketId: string,
  event: RoomV2Event
): StudioTicket {
  const ticket = deps.store.get(ticketId)
  if (!ticket || ticket.kind !== 'proposal' || !ticket.ruleException) {
    throw new Error('studio_proposal_exception_invalid')
  }
  const authorization = approvedTicketDecision(deps.rooms, ticket, event)
  if (authorization.actor.kind !== 'operator') {
    throw new Error('studio_proposal_exception_user_required')
  }
  const at = (deps.now?.() ?? new Date()).toISOString()
  if (!authorization.decision.approve) {
    return deps.store.update(ticketId, (current) => ({
      ...current,
      status: 'accepted',
      report: authorization.decision.note || '用户未批准提案上限例外',
      updatedAt: at
    }))
  }
  const result = deps.store.update(ticketId, (current) => {
    const { approvalOwner: _approval, ...normal } = current
    return { ...normal, updatedAt: at }
  })
  postProposal(deps, result, ticket.requester.kind === 'agent' ? ticket.requester.agentId : '用户')
  return result
}
