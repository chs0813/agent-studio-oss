import { z } from 'zod'

/** Original engine identity, pinned by main. Connection epochs are not engine ownership. */
export const WorkflowReviewN8nIdentitySchema = z
  .object({
    engineConnectionId: z.string().min(1).max(240),
    workflowId: z.string().min(1).max(240),
    versionId: z.string().uuid(),
    executionId: z.string().min(1).max(240)
  })
  .strict()
export type WorkflowReviewN8nIdentity = z.infer<typeof WorkflowReviewN8nIdentitySchema>
