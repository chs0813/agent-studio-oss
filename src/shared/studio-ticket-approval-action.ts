import { z } from 'zod'

/** A host reference to the original hiring/staffing ticket, never model-supplied approval data. */
export const StudioTicketApprovalActionSchema = z
  .object({
    schemaVersion: z.literal(1),
    ticketId: z.string().min(1).max(240),
    kind: z.enum(['hire', 'staffing', 'proposal']),
    sourceHash: z.string().regex(/^[a-f0-9]{64}$/)
  })
  .strict()
export type StudioTicketApprovalAction = z.infer<typeof StudioTicketApprovalActionSchema>

export const StudioTicketApprovalExecutionSchema = z
  .object({
    schemaVersion: z.literal(1),
    requestId: z.string().min(1).max(240),
    ticketId: z.string().min(1).max(240),
    decisionId: z.string().min(1).max(240),
    sourceHash: z.string().regex(/^[a-f0-9]{64}$/),
    state: z.enum(['claimed', 'returned', 'not_started', 'unverifiable'])
  })
  .strict()
export type StudioTicketApprovalExecution = z.infer<typeof StudioTicketApprovalExecutionSchema>
