import { z } from 'zod'

/** The accepted delivery's place in Evolve: the stored source note and its outcome entry. */
export const StudioTicketKnowledgeSchema = z
  .object({
    sourceId: z.string().min(1).max(80),
    /** Vault-relative path of the stored note. */
    path: z.string().min(1).max(500),
    link: z.string().min(1).max(1000),
    outcomeRegistered: z.boolean(),
    at: z.string().datetime()
  })
  .strict()
export type StudioTicketKnowledge = z.infer<typeof StudioTicketKnowledgeSchema>
