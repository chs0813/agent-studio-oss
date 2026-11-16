import { z } from 'zod'

const id = z.string().trim().min(1).max(240)

/** Host-only reference to the immutable Room message; public approval tools cannot supply it. */
export const StudioRoomMentionActionSchema = z
  .object({
    schemaVersion: z.literal(1),
    kind: z.enum(['grant', 'mention_all']),
    replyId: id,
    membershipEpoch: z.number().int().nonnegative(),
    legacyAttentionId: id.optional()
  })
  .strict()
export type StudioRoomMentionAction = z.infer<typeof StudioRoomMentionActionSchema>

export {
  StudioRoomApprovalExecutionSchema as StudioRoomMentionExecutionSchema,
  type StudioRoomApprovalExecution as StudioRoomMentionExecution
} from './studio-room-approval-execution'
