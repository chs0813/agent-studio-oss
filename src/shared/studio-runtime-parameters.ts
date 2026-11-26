import { StudioOpsParametersSchema, defaultStudioOpsParameters } from './studio-runtime-events'
import { z } from 'zod'
import { SubscriptionRotationParametersSchema } from './studio-subscription-rotation'

export const STUDIO_RUNTIME_PARAMETER_LIMITS = {
  easelUpstreamCheckHours: { min: 1, max: 8_760, default: 168 },
  discussionExtensionMaxRounds: { min: 1, max: 20, default: 1 },
  discussionApprovalHours: { min: 1, max: 168, default: 24 },
  unknownMinutes: { min: 1, max: 10_080, default: 30 },
  ticketStaleHours: { min: 1, max: 8_760, default: 24 },
  directMessageHourlyLimit: { min: 1, max: 100, default: 20 },
  quotaProbeSeconds: { min: 15, max: 3_600, default: 60 },
  n8nCallbackRecoveryLimit: { min: 1, max: 250, default: 10 },
  notificationDedupMinutes: { min: 1, max: 1_440, default: 30 },
  notificationBatchSeconds: { min: 1, max: 30, default: 1 },
  pendingOverdueMinutes: { min: 1, max: 10_080, default: 15 },
  pendingToastSeconds: { min: 1, max: 60, default: 6 }
} as const

export const StudioRuntimeParameterValuesSchema = z
  .object({
    subscriptionRotation: SubscriptionRotationParametersSchema.partial().optional(),
    easelUpstreamCheckHours: z.number().int().min(1).max(8_760).optional(),
    operations: StudioOpsParametersSchema.optional(),
    approvalDigestEnabled: z.boolean().optional(),
    approvalDigestTime: z
      .string()
      .regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/)
      .optional(),
    approvalDigestNotifications: z.boolean().optional(),
    discussionExtensionMaxRounds: z.number().int().min(1).max(20).optional(),
    discussionApprovalHours: z.number().int().min(1).max(168).optional(),
    ticketStaleHours: z.number().int().min(1).max(8_760).optional(),
    directMessageHourlyLimit: z.number().int().min(1).max(100).optional(),
    notificationDedupMinutes: z.number().int().min(1).max(1_440).optional(),
    notificationBatchSeconds: z.number().int().min(1).max(30).optional(),
    pendingOverdueMinutes: z.number().int().min(1).max(10_080).optional(),
    pendingToastSeconds: z.number().int().min(1).max(60).optional(),
    pendingSystemNotifications: z.boolean().optional(),
    /** Retired 2026-11-11 (idle sweep removed); accepted only so saved settings still parse. */
    claudeIdleCompactionMinutes: z.number().int().min(0).max(54).optional(),
    quotaProbeSeconds: z
      .number()
      .int()
      .min(STUDIO_RUNTIME_PARAMETER_LIMITS.quotaProbeSeconds.min)
      .max(STUDIO_RUNTIME_PARAMETER_LIMITS.quotaProbeSeconds.max)
      .optional(),
    n8nCallbackRecoveryLimit: z
      .number()
      .int()
      .min(STUDIO_RUNTIME_PARAMETER_LIMITS.n8nCallbackRecoveryLimit.min)
      .max(STUDIO_RUNTIME_PARAMETER_LIMITS.n8nCallbackRecoveryLimit.max)
      .optional(),
    unknownMinutes: z
      .number()
      .int()
      .min(STUDIO_RUNTIME_PARAMETER_LIMITS.unknownMinutes.min)
      .max(STUDIO_RUNTIME_PARAMETER_LIMITS.unknownMinutes.max)
      .optional()
  })
  .strict()

export const StudioRuntimeParametersSchema = z.preprocess((input) => {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return input
  }
  return Object.fromEntries(
    Object.entries(input).filter(
      ([key]) => key !== 'quotaRecoveryMode' && key !== 'quotaRecoveryOverrides'
    )
  )
}, StudioRuntimeParameterValuesSchema)
export type StudioRuntimeParameters = z.infer<typeof StudioRuntimeParametersSchema>

export function resolveStudioRuntimeParameters(input?: StudioRuntimeParameters): Omit<
  Required<StudioRuntimeParameters>,
  'claudeIdleCompactionMinutes'
> & {
  subscriptionRotation: z.infer<typeof SubscriptionRotationParametersSchema>
} {
  const parsed = StudioRuntimeParametersSchema.safeParse(input ?? {})
  return {
    subscriptionRotation: SubscriptionRotationParametersSchema.parse(
      parsed.success ? (parsed.data.subscriptionRotation ?? {}) : {}
    ),
    approvalDigestEnabled: parsed.success ? (parsed.data.approvalDigestEnabled ?? true) : true,
    approvalDigestTime: parsed.success ? (parsed.data.approvalDigestTime ?? '21:00') : '21:00',
    approvalDigestNotifications: parsed.success
      ? (parsed.data.approvalDigestNotifications ?? true)
      : true,
    easelUpstreamCheckHours: parsed.success ? (parsed.data.easelUpstreamCheckHours ?? 168) : 168,
    discussionExtensionMaxRounds: parsed.success
      ? (parsed.data.discussionExtensionMaxRounds ?? 1)
      : 1,
    discussionApprovalHours: parsed.success ? (parsed.data.discussionApprovalHours ?? 24) : 24,
    operations: parsed.success
      ? (parsed.data.operations ?? defaultStudioOpsParameters())
      : defaultStudioOpsParameters(),
    directMessageHourlyLimit: parsed.success
      ? (parsed.data.directMessageHourlyLimit ??
        STUDIO_RUNTIME_PARAMETER_LIMITS.directMessageHourlyLimit.default)
      : STUDIO_RUNTIME_PARAMETER_LIMITS.directMessageHourlyLimit.default,
    ticketStaleHours: parsed.success
      ? (parsed.data.ticketStaleHours ?? STUDIO_RUNTIME_PARAMETER_LIMITS.ticketStaleHours.default)
      : STUDIO_RUNTIME_PARAMETER_LIMITS.ticketStaleHours.default,
    notificationDedupMinutes: parsed.success
      ? (parsed.data.notificationDedupMinutes ??
        STUDIO_RUNTIME_PARAMETER_LIMITS.notificationDedupMinutes.default)
      : STUDIO_RUNTIME_PARAMETER_LIMITS.notificationDedupMinutes.default,
    notificationBatchSeconds: parsed.success
      ? (parsed.data.notificationBatchSeconds ??
        STUDIO_RUNTIME_PARAMETER_LIMITS.notificationBatchSeconds.default)
      : STUDIO_RUNTIME_PARAMETER_LIMITS.notificationBatchSeconds.default,
    pendingOverdueMinutes: parsed.success
      ? (parsed.data.pendingOverdueMinutes ??
        STUDIO_RUNTIME_PARAMETER_LIMITS.pendingOverdueMinutes.default)
      : STUDIO_RUNTIME_PARAMETER_LIMITS.pendingOverdueMinutes.default,
    pendingToastSeconds: parsed.success
      ? (parsed.data.pendingToastSeconds ??
        STUDIO_RUNTIME_PARAMETER_LIMITS.pendingToastSeconds.default)
      : STUDIO_RUNTIME_PARAMETER_LIMITS.pendingToastSeconds.default,
    pendingSystemNotifications: parsed.success
      ? (parsed.data.pendingSystemNotifications ?? true)
      : true,
    quotaProbeSeconds: parsed.success
      ? (parsed.data.quotaProbeSeconds ?? STUDIO_RUNTIME_PARAMETER_LIMITS.quotaProbeSeconds.default)
      : STUDIO_RUNTIME_PARAMETER_LIMITS.quotaProbeSeconds.default,
    n8nCallbackRecoveryLimit: parsed.success
      ? (parsed.data.n8nCallbackRecoveryLimit ??
        STUDIO_RUNTIME_PARAMETER_LIMITS.n8nCallbackRecoveryLimit.default)
      : STUDIO_RUNTIME_PARAMETER_LIMITS.n8nCallbackRecoveryLimit.default,
    unknownMinutes: parsed.success
      ? (parsed.data.unknownMinutes ?? STUDIO_RUNTIME_PARAMETER_LIMITS.unknownMinutes.default)
      : STUDIO_RUNTIME_PARAMETER_LIMITS.unknownMinutes.default
  }
}
