import { z } from 'zod'

const id = z.string().trim().min(1).max(240)
/** Durable domain execution receipts in the original Room event stream. */
export const StudioRoomApprovalExecutionSchema = z
  .object({
    schemaVersion: z.literal(1),
    requestId: id,
    replyId: id,
    state: z.enum(['claimed', 'returned', 'not_started', 'unverifiable']),
    decisionId: id
  })
  .strict()
export type StudioRoomApprovalExecution = z.infer<typeof StudioRoomApprovalExecutionSchema>
