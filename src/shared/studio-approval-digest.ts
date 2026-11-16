import { z } from 'zod'
import { STUDIO_APPROVAL_KINDS } from './studio-approval-policy'

export const StudioApprovalDigestGroupSchema = z
  .object({
    kind: z.enum([...STUDIO_APPROVAL_KINDS, 'legacy']),
    decidedBy: z.string().min(1).max(180),
    decision: z.enum(['approve', 'decline', 'escalate']),
    count: z.number().int().nonnegative(),
    currency: z
      .string()
      .regex(/^[A-Z]{3}$/)
      .nullable(),
    amountMinor: z.number().int().nonnegative().nullable()
  })
  .strict()
export const StudioApprovalDigestSchema = z
  .object({
    day: z.iso.date(),
    startAt: z.iso.datetime(),
    endAt: z.iso.datetime(),
    groups: z.array(StudioApprovalDigestGroupSchema).max(500),
    truncated: z.boolean()
  })
  .strict()
export type StudioApprovalDigestData = z.infer<typeof StudioApprovalDigestSchema>
