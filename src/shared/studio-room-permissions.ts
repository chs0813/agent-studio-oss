import { z } from 'zod'
const mode = z.enum(['legacy', 'allow', 'deny', 'approval'])
/** Host-written result for text routing; no role policies or native transcripts are copied. */
export const StudioRoomPermissionReceiptSchema = z
  .object({
    schemaVersion: z.literal(1),
    policyRevision: z.number().int().nonnegative(),
    projectId: z.string().min(1).max(240).nullable(),
    invite: mode,
    mentionAll: mode
  })
  .strict()
export type StudioRoomPermissionReceipt = z.infer<typeof StudioRoomPermissionReceiptSchema>
export const StudioRoomMentionDecisionSchema = z
  .object({
    replyId: z.string().min(1).max(240),
    decision: z.enum(['approve', 'dismiss'])
  })
  .strict()
