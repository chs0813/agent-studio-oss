import type { StudioTicket } from '../../shared/studio-ticket'

const PRIORITY = { high: '高', normal: '普通', low: '低' } as const

/** What the department's lead reads when a ticket reaches it, or comes back returned. */
export function ticketDispatchText(ticket: StudioTicket): string {
  return [
    `工单：${ticket.title}（优先级：${PRIORITY[ticket.priority]}）`,
    `目标：${ticket.goal}`,
    `验收标准：${ticket.acceptance}`,
    ...(ticket.workspaces ?? []).map(
      (ref) =>
        `${ref.execution ? '执行工作区' : '协作目录'}（${ref.hostId}，工作区 ${ref.workspaceId}）：${ref.workspacePath}`
    ),
    ...(ticket.returns > 0 && ticket.reviewNote
      ? [`上次交付被退回（第 ${ticket.returns} 次）：${ticket.reviewNote}`]
      : []),
    `[${ticket.assignee ? '你承接本工单' : `你是「${ticket.department}」的负责人`}。开始前可用 studio_search_knowledge 查相关 SOP、失败记录和方法，用上的用 studio_knowledge_feedback 报告。把工作拆给部门成员：用 studio_create_review_task 派发，ticketId 填 ${ticket.ticketId}；也可以自己完成。`,
    '全部完成并按验收标准检查后，用 studio_deliver_ticket 交付，写清做了什么、产出在哪里、还有什么没做]'
  ].join('\n')
}

/** What the requester reads when the department delivers. */
export function ticketDeliveryText(ticket: StudioTicket): string {
  return [
    `「${ticket.department}」交付了工单：${ticket.title}`,
    `验收标准：${ticket.acceptance}`,
    ...(ticket.workspaces ?? []).map(
      (ref) => `协作目录（${ref.hostId}，工作区 ${ref.workspaceId}）：${ref.workspacePath}`
    ),
    `交付说明：${ticket.report ?? ''}`,
    `[请按验收标准检查。通过就用 studio_review_ticket 验收（ticketId: ${ticket.ticketId}，verdict: accept）；`,
    '不通过就退回（verdict: return），note 写清哪里不符合、要怎么改]'
  ].join('\n')
}

/** What the lead reads when the requester or the operator accepts its delivery. */
export function ticketAcceptedText(ticket: StudioTicket): string {
  return [
    `工单已验收：${ticket.title}`,
    '[这张工单已经结束。收尾部门内为它派出的任务；不需要再交付]'
  ].join('\n')
}

/** What the requester and the lead read when a ticket was returned too often. */
export function ticketEscalatedText(ticket: StudioTicket): string {
  return [
    `工单已上报用户：${ticket.title}`,
    `退回 ${ticket.returns} 次仍未通过，最后一次意见：${ticket.reviewNote ?? ''}`,
    '[等用户决定验收或退回；在那之前不要再交付或退回]'
  ].join('\n')
}
