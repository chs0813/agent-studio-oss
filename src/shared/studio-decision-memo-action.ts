import { z } from 'zod'

/** Host-owned references; the model cannot declare which report an approval executes. */
export const StudioDecisionMemoActionSchema = z
  .object({
    schemaVersion: z.literal(1),
    replyId: z.string().trim().min(1).max(240),
    summaryRequestId: z.string().trim().min(1).max(240)
  })
  .strict()
export type StudioDecisionMemoAction = z.infer<typeof StudioDecisionMemoActionSchema>
