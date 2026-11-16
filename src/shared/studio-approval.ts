import { StudioApprovalPlanInputSchema } from './studio-approval-plan'
import { ClaudeAiConnectorRequestSchema } from './claude-ai-connector-authorization'
import type { HireRequest } from './studio-hire-request'
import { StudioKnowledgeApprovalSchema } from './studio-knowledge-approval'
import { DiscussionExtensionRequestSchema } from './studio-discussion'
import { z } from 'zod'
import { StudioApprovalAmountSchema } from './studio-approval-policy'

const text = (max: number) => z.string().trim().min(1).max(max)

/** What needs the operator's yes before an Agent goes ahead. */
export const STUDIO_APPROVAL_CATEGORIES = [
  'organization',
  'spend',
  'publish',
  'irreversible',
  'privacy',
  'conversation',
  'discussion',
  'knowledge',
  'workflow',
  'claude_ai_connectors'
] as const
export type StudioApprovalCategory = (typeof STUDIO_APPROVAL_CATEGORIES)[number]

export const STUDIO_APPROVAL_CATEGORY_LABELS: Record<StudioApprovalCategory, string> = {
  organization: '组织变更',
  spend: '花钱',
  publish: '对外发布',
  irreversible: '不可逆操作',
  privacy: '隐私事项',
  conversation: '增加私信往返',
  discussion: '增加讨论轮次',
  knowledge: '知识审核',
  workflow: '工作流节点',
  claude_ai_connectors: '临时启用 claude.ai 连接器'
}

export const StudioApprovalRequestSchema = z
  .object({
    category: z.enum(STUDIO_APPROVAL_CATEGORIES),
    plan: StudioApprovalPlanInputSchema.optional(),
    title: text(200),
    detail: text(4000),
    /** For spending: how much, in words, such as "约 200 元/月". */
    amount: text(200).optional(),
    amountValue: StudioApprovalAmountSchema.describe(
      'Requester-declared amount for review only; this is not a verified cost or automatic spending authorization.'
    ).optional(),
    discussion: DiscussionExtensionRequestSchema.optional(),
    knowledge: StudioKnowledgeApprovalSchema.optional(),
    claudeAiConnectors: ClaudeAiConnectorRequestSchema.optional()
  })
  .strict()
  .refine((value) => !value.plan || value.category === 'organization', {
    message: 'studio_approval_plan_organization_only',
    path: ['plan']
  })
  .refine((value) => (value.category === 'claude_ai_connectors') === !!value.claudeAiConnectors, {
    message: 'Connector approvals require their original request',
    path: ['claudeAiConnectors']
  })
  .refine((value) => (value.category === 'knowledge') === !!value.knowledge, {
    message: 'Knowledge approvals require their original snapshot',
    path: ['knowledge']
  })

export const StudioApprovalDecisionSchema = z
  .object({
    roomId: text(160),
    attentionId: text(160),
    decision: z.enum(['approve', 'decline', 'escalate', 'revoke']),
    note: text(2000).optional()
  })
  .strict()

export const StudioApprovalListSchema = z
  .object({
    roomId: z.string().trim().min(1).max(240).optional(),
    attentionId: z.string().trim().min(1).max(240).optional()
  })
  .strict()
  .refine((value) => !value.attentionId || !!value.roomId, {
    message: 'attentionId requires its original roomId',
    path: ['roomId']
  })

export type StudioApprovalEntry = {
  attentionId: string
  roomId: string
  roomTitle: string
  requesterId: string
  requesterName: string
  body: string
  status: 'open' | 'resolved'
  createdAt: string
  claudeAiConnectors?: boolean
  proposalRuleException?: NonNullable<HireRequest['ruleException']>
}

/** Attention ids of approval requests carry this prefix; other approval items do not. */
export const STUDIO_APPROVAL_ATTENTION_PREFIX = 'studio-approval-'
