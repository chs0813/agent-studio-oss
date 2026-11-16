import { z } from 'zod'
const id = z.string().trim().min(1).max(160)

export const StudioTicketFeedbackEventSchema = z.enum([
  'ticket_created',
  'ticket_dispatched',
  'execution_started',
  'ticket_closed',
  'execution_failed',
  'execution_blocked',
  'execution_interrupted',
  'execution_unverifiable',
  'execution_unresponsive',
  'execution_reported',
  'execution_report_missing',
  'review_pending',
  'review_rework',
  'review_accepted',
  'task_delivered'
])
export type StudioTicketFeedbackEvent = z.infer<typeof StudioTicketFeedbackEventSchema>
export const StudioTicketFeedbackRouteSchema = z
  .object({
    id,
    event: StudioTicketFeedbackEventSchema,
    targetRoleIds: z.array(id).max(50),
    includeSupervisor: z.boolean().optional(),
    afterSeconds: z.number().int().min(1).max(604800).optional()
  })
  .strict()
  .refine((route) => route.includeSupervisor === true || route.targetRoleIds.length > 0, {
    message: 'Select the supervisor or at least one role'
  })
  .refine(
    (route) =>
      !['execution_unresponsive', 'execution_report_missing', 'review_pending'].includes(
        route.event
      ) || route.afterSeconds !== undefined,
    {
      message: 'A timed reminder requires a configured delay'
    }
  )
export type StudioTicketFeedbackRoute = z.infer<typeof StudioTicketFeedbackRouteSchema>
export const StudioTicketFeedbackRoutesSchema = z
  .array(StudioTicketFeedbackRouteSchema)
  .min(1)
  .max(20)

/**
 * Applies to a ticket that has no routes of its own, so a failed or silent dispatch always
 * reaches the supervisor instead of leaving the ticket "in progress" unnoticed. A held or
 * waiting dispatch is routine for a short while (a busy or new member), hence the delay.
 */
export const DEFAULT_TICKET_FEEDBACK_ROUTES: readonly StudioTicketFeedbackRoute[] = [
  { id: 'default-failed', event: 'execution_failed', targetRoleIds: [], includeSupervisor: true },
  {
    id: 'default-unverifiable',
    event: 'execution_unverifiable',
    targetRoleIds: [],
    includeSupervisor: true
  },
  {
    id: 'default-interrupted',
    event: 'execution_interrupted',
    targetRoleIds: [],
    includeSupervisor: true
  },
  {
    id: 'default-blocked',
    event: 'execution_blocked',
    targetRoleIds: [],
    includeSupervisor: true,
    afterSeconds: 15 * 60
  },
  {
    id: 'default-no-report',
    event: 'execution_report_missing',
    targetRoleIds: [],
    includeSupervisor: true,
    afterSeconds: 60 * 60
  }
]
