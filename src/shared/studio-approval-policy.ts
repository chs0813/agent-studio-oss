import { z } from 'zod'

/** These kinds name original action owners; a route never executes the underlying action. */
export const STUDIO_APPROVAL_KINDS = [
  'knowledge',
  'spend',
  'publish',
  'irreversible',
  'privacy',
  'conversation',
  'discussion',
  'decision_memo',
  'hiring',
  'organization',
  'ticket_review',
  'mention_grant',
  'direct_message',
  'human_required',
  'quota_recovery',
  'workflow',
  'permission',
  'external_agent',
  'unknown_result',
  'native_tool',
  'inspection_ticket',
  'claude_ai_connectors'
] as const
export const StudioApprovalKindSchema = z.enum(STUDIO_APPROVAL_KINDS)
export type StudioApprovalKind = z.infer<typeof StudioApprovalKindSchema>
/** Sensitive actions always require the user's decision, across every system. */
export function isOperatorOnlyApprovalKind(kind: StudioApprovalKind): boolean {
  return kind === 'spend' || kind === 'publish' || kind === 'irreversible' || kind === 'privacy'
}
export function isStudioRuntimeApprovalKind(kind: StudioApprovalKind): boolean {
  return kind === 'quota_recovery' || kind === 'inspection_ticket'
}
export const StudioApprovalModeSchema = z.enum(['auto', 'superior', 'operator', 'forbidden'])
export type StudioApprovalMode = z.infer<typeof StudioApprovalModeSchema>
const currency = z.string().regex(/^[A-Z]{3}$/)
const count = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER)
export const StudioApprovalAmountSchema = z.object({ currency, minor: count }).strict()

/** Who decides a `superior` route: the requester's manager, or the 总管 (CEO) directly. */
export const StudioApprovalApproverSchema = z.enum(['superior', 'chief'])
export type StudioApprovalApprover = z.infer<typeof StudioApprovalApproverSchema>

export const StudioApprovalRuleSchema = z
  .object({
    mode: StudioApprovalModeSchema,
    approver: StudioApprovalApproverSchema.optional(),
    amountTiers: z
      .array(
        z
          .object({
            currency,
            maxMinor: count,
            mode: StudioApprovalModeSchema
          })
          .strict()
      )
      .max(32)
      .optional(),
    rateLimit: z
      .object({
        hour: count.optional(),
        day: count.optional(),
        overflow: z.enum(['superior', 'operator'])
      })
      .strict()
      .refine((value) => value.hour !== undefined || value.day !== undefined)
      .optional(),
    timeout: z
      .object({
        minutes: z.number().int().min(1).max(43200),
        action: z.enum(['superior', 'operator', 'forbidden', 'wait'])
      })
      .strict()
      .optional()
  })
  .strict()
export type StudioApprovalRule = z.infer<typeof StudioApprovalRuleSchema>
const rules = z.partialRecord(StudioApprovalKindSchema, StudioApprovalRuleSchema)
export const StudioApprovalPolicySchema = z
  .object({
    schemaVersion: z.literal(1),
    superiorHourlyLimit: count.optional(),
    global: rules,
    byRole: z
      .record(z.string().min(1).max(160), rules)
      .refine((value) => Object.keys(value).length <= 200)
      .optional()
  })
  .strict()
export type StudioApprovalPolicy = z.infer<typeof StudioApprovalPolicySchema>
export const StudioApprovalPolicyWriteSchema = z
  .object({
    expectedRevision: count,
    policy: StudioApprovalPolicySchema
  })
  .strict()
  .superRefine(({ policy }, context) => {
    const rules = [policy.global, ...Object.values(policy.byRole ?? {})]
    if (rules.some((entry) => entry.quota_recovery || entry.inspection_ticket)) {
      context.addIssue({
        code: 'custom',
        path: ['policy'],
        message: 'studio_approval_runtime_parameters_owner_required'
      })
    }
  })
export type StudioApprovalPolicyWrite = z.infer<typeof StudioApprovalPolicyWriteSchema>

const id = z.string().min(1).max(160)
export const StudioApprovalRouteSchema = z
  .object({
    mode: StudioApprovalModeSchema,
    approverId: id.nullable(),
    policyRevision: count,
    superiorHourlyLimit: count.optional(),
    source: z.enum(['legacy', 'global', 'role', 'reporting_line', 'approval_plan']),
    conditionsHit: z.array(z.string().max(200)).max(40),
    rule: StudioApprovalRuleSchema.optional(),
    expiresAt: z.string().datetime().optional(),
    escalations: z
      .array(
        z
          .object({
            at: z.string().datetime(),
            from: id.nullable(),
            to: id.nullable()
          })
          .strict()
      )
      .max(401)
  })
  .strict()
export type StudioApprovalRoute = z.infer<typeof StudioApprovalRouteSchema>
export const StudioApprovalRecordSchema = z
  .object({
    kind: StudioApprovalKindSchema,
    requestId: id,
    requesterId: id,
    communicationParticipants: z.array(id).optional(),
    projectId: id.nullable().optional(),
    route: StudioApprovalRouteSchema,
    amount: StudioApprovalAmountSchema.optional(),
    decision: z.enum(['approve', 'decline', 'escalate']).optional(),
    decidedBy: z.string().min(1).max(180).optional(),
    decisionNote: z.string().max(2000).optional()
  })
  .strict()
export type StudioApprovalRecord = z.infer<typeof StudioApprovalRecordSchema>
