import { StudioRuntimeOperationRefSchema } from './studio-runtime-operation-ref'
import { z } from 'zod'
import { StudioPermissionIdSchema } from './studio-role-permissions'
import { StudioApprovalPolicySchema } from './studio-approval-policy'
import { StudioApprovalDigestSchema } from './studio-approval-digest'

export const StudioRuntimeEventKindSchema = z.enum([
  'delivery',
  'attention',
  'quota',
  'folder',
  'ticket',
  'approval',
  'queue',
  'alert',
  'notification',
  'inspection',
  'automation',
  'workflow',
  'external_sync',
  'organization'
])
export const StudioRuntimeEventSchema = z
  .object({
    id: z.string(),
    at: z.iso.datetime({ offset: true }),
    kind: StudioRuntimeEventKindSchema,
    level: z.enum(['info', 'warn', 'error']),
    operation: StudioRuntimeOperationRefSchema.optional(),
    objectId: z.string().min(1).max(240),
    agentId: z.string().max(200).nullable(),
    roomId: z.string().max(200).nullable(),
    sessionId: z.string().max(200).nullable(),
    ticketId: z.string().max(200).nullable(),
    state: z.string().regex(/^[a-z0-9_:-]{1,100}$/),
    reason: z
      .string()
      .regex(/^[a-z0-9_:-]{1,100}$/)
      .nullable(),
    count: z.number().int().nonnegative().optional(),
    modelSelection: z
      .object({
        system: z.string().min(1).max(100),
        model: z.string().min(1).max(300),
        source: z.enum(['default', 'manual'])
      })
      .strict()
      .optional(),
    approvalDigest: StudioApprovalDigestSchema.optional(),
    permissionCheck: z
      .object({
        policyRevision: z.number().int().nonnegative(),
        projectId: z.string().nullable(),
        permissionIds: z.array(StudioPermissionIdSchema).min(1).max(8),
        result: z.literal('deny')
      })
      .strict()
      .optional(),
    approvalPolicyChange: z
      .object({
        actor: z.literal('operator'),
        beforeRevision: z.number().int().nonnegative(),
        afterRevision: z.number().int().nonnegative(),
        before: StudioApprovalPolicySchema.optional(),
        after: StudioApprovalPolicySchema
      })
      .strict()
      .optional()
  })
  .strict()
export type StudioRuntimeEvent = z.infer<typeof StudioRuntimeEventSchema>
export type StudioRuntimeEventInput = Omit<
  StudioRuntimeEvent,
  'id' | 'at' | 'agentId' | 'roomId' | 'sessionId' | 'ticketId' | 'reason'
> &
  Partial<
    Pick<StudioRuntimeEvent, 'at' | 'agentId' | 'roomId' | 'sessionId' | 'ticketId' | 'reason'>
  >

export const StudioOpsParametersSchema = z
  .object({
    retentionDays: z.number().int().min(1).max(365).default(30),
    eventLimit: z.number().int().min(500).max(500_000).default(50_000),
    workingMinutes: z.number().int().min(1).max(10_080).default(20),
    heldMinutes: z.number().int().min(1).max(10_080).default(10),
    failureCount: z.number().int().min(1).max(100).default(3),
    failureWindowMinutes: z.number().int().min(1).max(10_080).default(60),
    folderSeconds: z.number().int().min(1).max(3_600).default(30),
    systemNotifications: z.boolean().default(true),
    inspectionFrequency: z.enum(['adaptive', 'four_hourly', 'daily', 'weekly']).default('adaptive'),
    frequentHours: z.number().int().min(1).max(168).default(4),
    dailyHours: z.number().int().min(1).max(168).default(24),
    weeklyDays: z.number().int().min(1).max(90).default(7),
    healthyDays: z.number().int().min(1).max(90).default(7),
    unhealthyRuns: z.number().int().min(1).max(20).default(3),
    autoRepairTicket: z.boolean().default(false)
  })
  .strict()
export type StudioOpsParameters = z.infer<typeof StudioOpsParametersSchema>
export const defaultStudioOpsParameters = (): StudioOpsParameters =>
  StudioOpsParametersSchema.parse({})
