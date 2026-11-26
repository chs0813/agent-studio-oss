import { z } from 'zod'
import { ModelTierSchema } from './studio-model-tiers'

const text = (max: number) => z.string().trim().min(1).max(max)

export const HireSystemSchema = z.enum([
  'claude',
  'codex',
  'grok',
  'hermes',
  'antigravity',
  'opencode'
])

/**
 * What the new post may do beyond its department's existing scope. `department` alone means it
 * stays within what the department already has; any other entry needs the user (2026-10-30 rule).
 */
export const HirePermissionSchema = z.enum([
  'department',
  'external_publish',
  'secrets_or_private_data',
  'cross_department_write',
  'irreversible'
])
export type HirePermission = z.infer<typeof HirePermissionSchema>

export const HireRuleExceptionSchema = z
  .object({
    reason: text(2000),
    userSpecified: z.boolean()
  })
  .strict()
  .describe(
    '申请默认组织规则的例外；reason说明理由，userSpecified表示是否用户指定。始终交用户审批，总管不能代批。'
  )

export const HireEscalationReasonSchema = z.enum([
  'new_system',
  'new_permission',
  'new_spend',
  'chief_requester',
  'system_rule_exception'
])
export type HireEscalationReason = z.infer<typeof HireEscalationReasonSchema>

export const HireEscalationSchema = z
  .object({
    toUser: z.boolean(),
    reasons: z.array(HireEscalationReasonSchema).max(5)
  })
  .strict()
export type HireEscalation = z.infer<typeof HireEscalationSchema>

/**
 * The stored hire request. Fields added for the tiered approval are optional here so tickets
 * filed before them still read; new submissions go through HireSubmissionSchema.
 */
export const HireRequestSchema = z
  .object({
    postName: text(80),
    system: HireSystemSchema,
    roleTemplateId: z.string().trim().min(1).max(240).nullable().default(null),
    /** strong, standard or light; staff normally stay on standard. */
    modelTier: ModelTierSchema.nullable().default(null),
    reason: text(2000),
    responsibilities: text(2000).optional(),
    /** Fill this existing vacant post, in whichever department it is, instead of adding a new one. */
    vacantPostId: z.string().trim().min(1).max(240).optional(),
    permissions: z.array(HirePermissionSchema).min(1).max(5).optional(),
    expectedUsage: text(400).optional(),
    newSpend: z.boolean().optional(),
    ruleException: HireRuleExceptionSchema.optional(),
    /** Decided by Studio when the request is filed; never taken from the requester. */
    escalation: HireEscalationSchema.optional()
  })
  .strict()
export type HireRequest = z.infer<typeof HireRequestSchema>

/** A new hire request must state every field; a missing one is refused before it is filed. */
export const HireSubmissionSchema = z
  .object({
    postName: text(80),
    responsibilities: text(2000),
    system: HireSystemSchema,
    modelTier: ModelTierSchema,
    permissions: z.array(HirePermissionSchema).min(1).max(5),
    expectedUsage: text(400),
    reason: text(2000),
    newSpend: z.boolean(),
    ruleException: HireRuleExceptionSchema.optional(),
    roleTemplateId: z.string().trim().min(1).max(240).nullable().default(null),
    vacantPostId: z.string().trim().min(1).max(240).optional()
  })
  .strict()
export type HireSubmission = z.infer<typeof HireSubmissionSchema>

/**
 * Who approves a hire (user rule 2026-10-30, revised 2026-10-30: the strong tier no longer goes to
 * the user). The 总管 approves unless the request uses a system the organization does not run yet,
 * asks for permissions beyond the department, adds spend, or comes from the 总管 itself.
 */
export function classifyHireEscalation(input: {
  request: {
    system: HireSubmission['system']
    permissions: readonly HirePermission[]
    newSpend: boolean
    ruleException?: HireSubmission['ruleException']
  }
  systemsInUse: readonly string[]
  requesterIsChief: boolean
}): HireEscalation {
  const reasons: HireEscalationReason[] = []
  if (!input.systemsInUse.includes(input.request.system)) {
    reasons.push('new_system')
  }
  if (input.request.permissions.some((permission) => permission !== 'department')) {
    reasons.push('new_permission')
  }
  if (input.request.newSpend) {
    reasons.push('new_spend')
  }
  if (input.requesterIsChief) {
    reasons.push('chief_requester')
  }
  if (input.request.ruleException) {
    reasons.push('system_rule_exception')
  }
  return { toUser: reasons.length > 0, reasons }
}

export const HIRE_ESCALATION_LABELS: Record<HireEscalationReason, string> = {
  new_system: '使用组织里没用过的系统',
  new_permission: '需要超出本部门范围的权限',
  new_spend: '新增付费',
  chief_requester: '申请人是总管本人',
  system_rule_exception: '系统选择不符合默认规则，申请例外'
}

export function hireRuleExceptionLine(request: Pick<HireRequest, 'ruleException'>): string {
  const exception = request.ruleException
  return exception
    ? `例外申请（${exception.userSpecified ? '用户指定' : '特殊情况'}）：${exception.reason}。须由用户审批，总管不能代批。`
    : ''
}

export const HIRE_SYSTEM_RULE_GUIDANCE =
  '招聘的系统选择遵循默认规则；特殊情况或用户指定时，可以通过 studio_request_hire 的 ruleException（reason、userSpecified）向用户申请例外，总管不能代批。'
