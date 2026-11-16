import { i18n, translate } from './i18n'

const COPY = {
  en: {
    heading: 'Tickets',
    empty: 'No tickets yet. Approved decision memos become tickets for departments.',
    waiting: 'Waiting for department',
    open: 'In progress',
    delivered: 'Awaiting acceptance',
    accepted: 'Done',
    escalated: 'Needs you',
    department_missing: 'The department does not exist yet',
    room_missing: 'The department has no Room yet',
    lead_missing: 'The department has no lead in its Room',
    post_vacant: 'The assigned post has no eligible holder in this scope',
    workspace_preparing: 'Preparing the collaboration workspace',
    workspace_unavailable: 'The collaboration workspace is unavailable',
    dispatch_held: 'Dispatch paused (quota); it resumes by itself',
    dispatch_failed: 'Dispatch failed: the lead never received it',
    dispatch_stuck: 'Dispatched, but the lead has not started',
    goal: 'Goal',
    acceptance: 'Done when',
    report: 'Delivery report',
    returned: 'Returned {{count}} time(s): {{note}}',
    tasks: 'Member tasks',
    accept: 'Accept',
    return: 'Return',
    returnNote: 'What needs to change',
    send: 'Send back',
    cancel: 'Cancel',
    from: '{{department}} · owner {{lead}}',
    fromFormer: '{{department}} · original owner {{lead}} (the post has changed hands)',
    failed: 'Could not update the ticket. Refresh and try again.'
  },
  zh: {
    heading: '工单',
    empty: '还没有工单。决策纪要批准后，工作项会成为各部门的工单。',
    waiting: '等待部门',
    open: '进行中',
    delivered: '待验收',
    accepted: '已完成',
    escalated: '需要你处理',
    department_missing: '部门还不存在',
    room_missing: '部门还没有群聊',
    lead_missing: '部门群聊里还没有负责人',
    post_vacant: '承接岗位当前没有可派发的在职人选',
    workspace_preparing: '正在准备协作工作区',
    workspace_unavailable: '协作工作区当前不可用',
    dispatch_held: '派单已暂停（额度），恢复后自动继续',
    dispatch_failed: '派单失败：负责人没有收到',
    dispatch_stuck: '已派单，但负责人迟迟没开工',
    goal: '目标',
    acceptance: '验收标准',
    report: '交付说明',
    returned: '已退回 {{count}} 次：{{note}}',
    tasks: '组员任务',
    accept: '验收通过',
    return: '退回',
    returnNote: '需要改什么',
    send: '退回',
    cancel: '取消',
    from: '{{department}} · 负责人 {{lead}}',
    fromFormer: '{{department}} · 原负责人 {{lead}}（岗位已换人）',
    failed: '更新工单失败，请刷新后重试。'
  }
} as const

export type StudioTicketCopyKey = keyof typeof COPY.en

export function ticketCopy(
  key: StudioTicketCopyKey,
  values: Record<string, string | number> = {}
): string {
  const text = translate(
    `agentStudio.ticket.${key}`,
    COPY[i18n.language === 'zh' ? 'zh' : 'en'][key]
  )
  return Object.entries(values).reduce(
    (result, [name, value]) => result.replaceAll(`{{${name}}}`, String(value)),
    text
  )
}
