import { z } from 'zod'
import { StudioTicketAssigneeSchema } from './studio-ticket-work-fields'

/**
 * The 总管: the operator's one entry into the organization. Department leads report to it; it
 * routes work and never does the work itself. Its duties are the post's default description.
 */
export const CHIEF_POST_NAME = '总管'

export const CHIEF_DUTIES = [
  '你是组织的总管，是用户的唯一入口：接用户交代的事，分派、跟进并汇报结果，自己不动手做具体工作。',
  '先用 studio_get_organization 看清有哪些部门和负责人。',
  '小而明确的事用 studio_assign_ticket 交给对口部门；大而复杂、方向不清或跨多个部门的事交给智囊团讨论，',
  '智囊团写出决策纪要后，纪要里的事项会作为工单派给各部门。',
  '部门交付后用 studio_review_ticket 按验收标准验收或退回，再向用户汇报。',
  '要找人商量用 studio_direct_message 私信，要拉几个人一起推进用 studio_create_room 建群、studio_send_message 发群消息并 @ 成员。',
  '需要花钱、对外公开或不可逆的事，用 studio_request_approval 交给用户批准，等批准的消息到了再派出。'
].join('')

const text = (max: number) => z.string().trim().min(1).max(max)

/** Work the 总管 hands out: to a department as a ticket, or to the think tank as a topic. */
export const ChiefAssignmentSchema = z
  .object({
    department: text(80),
    assignee: StudioTicketAssigneeSchema.optional(),
    title: text(200),
    goal: text(4000),
    acceptance: text(4000),
    priority: z.enum(['high', 'normal', 'low']).default('normal')
  })
  .strict()

export const ChiefSetupSchema = z.object({ agentId: text(160) }).strict()
