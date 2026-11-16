import { z } from 'zod'

export const workBuddyCanaryIdentitySchema = z
  .object({
    sessionId: z.string().min(1).max(200),
    cwd: z.string().min(1),
    providerHome: z.string().min(1),
    modelTurnSubmitted: z.boolean().optional(),
    gatewayTurnSubmitted: z.boolean().optional(),
    refusalTurnSubmitted: z.boolean().optional(),
    toolTurnSubmitted: z.boolean().optional(),
    toolTurnAttempts: z.number().int().min(1).max(2).optional()
  })
  .strict()

export type WorkBuddyCanaryIdentity = z.infer<typeof workBuddyCanaryIdentitySchema>
