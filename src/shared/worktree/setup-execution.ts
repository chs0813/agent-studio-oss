import { z } from 'zod'

export const WorktreeSetupExecutionSchema = z
  .object({
    startupPolicy: z.enum(['start-immediately', 'wait-for-setup']),
    state: z.enum(['live', 'unverifiable', 'exited']),
    terminalHandle: z.string().min(1).optional(),
    completionToken: z.string().min(1).optional(),
    exitCode: z.number().int().nullable().optional()
  })
  .strict()
export type WorktreeSetupExecution = z.infer<typeof WorktreeSetupExecutionSchema>
