import { z } from 'zod'
import { StudioExternalTaskSourceSchema } from './studio-external-task-ticket'
const id = z.string().trim().min(1).max(240)
const digest = z.string().regex(/^[a-f0-9]{64}$/)
export const StudioExternalWritebackIntentSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('comment'),
      summary: z.string().trim().min(1).max(20000),
      pullRequestId: id.optional()
    })
    .strict(),
  z.object({ kind: z.literal('set_state'), stateId: id }).strict()
])
export const StudioExternalWritebackRequestSchema = z
  .object({
    ticketId: id,
    roomId: id,
    expectedDeliveryHash: digest,
    action: StudioExternalWritebackIntentSchema
  })
  .strict()
/** Only references frozen by the original ticket owner enter the approval Queue. */
export const StudioExternalWritebackActionSchema = z
  .object({
    kind: z.literal('external_task_writeback'),
    ticketId: id,
    attemptId: z.uuid(),
    roomId: id,
    sourceHash: digest,
    deliveryHash: digest,
    actionHash: digest
  })
  .strict()
export const StudioExternalWritebackAttemptSchema = z
  .object({
    action: StudioExternalWritebackActionSchema,
    source: StudioExternalTaskSourceSchema,
    intent: StudioExternalWritebackIntentSchema,
    body: z.string().max(24000),
    expectedState: z.object({ id, name: id }).strict().optional(),
    status: z.enum(['pending', 'declined', 'blocked', 'sending', 'confirmed', 'unverifiable']),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
    blocker: z.literal('preflight_unverifiable').optional(),
    providerAccepted: z.boolean().optional(),
    approvalRequestId: id.optional(),
    approvalDecisionId: id.optional(),
    receipt: z
      .object({ id: id, url: z.string().url().optional(), state: id.optional() })
      .strict()
      .optional()
  })
  .strict()
export type StudioExternalWritebackAction = z.infer<typeof StudioExternalWritebackActionSchema>
export type StudioExternalWritebackIntent = z.infer<typeof StudioExternalWritebackIntentSchema>
export type StudioExternalWritebackRequest = z.infer<typeof StudioExternalWritebackRequestSchema>
export type StudioExternalWritebackAttempt = z.infer<typeof StudioExternalWritebackAttemptSchema>
export type StudioExternalWritebackPreview = {
  deliveryHash: string
  attempts: StudioExternalWritebackAttempt[]
}
