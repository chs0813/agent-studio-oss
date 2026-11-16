import { z } from 'zod'

const id = z.string().trim().min(1).max(160)
import {
  StudioTicketFeedbackEventSchema as OrganizationTaskFeedbackEventSchema,
  StudioTicketFeedbackRouteSchema as OrganizationTaskFeedbackRouteSchema
} from './studio-ticket-feedback'
export {
  StudioTicketFeedbackEventSchema as OrganizationTaskFeedbackEventSchema,
  StudioTicketFeedbackRouteSchema as OrganizationTaskFeedbackRouteSchema
} from './studio-ticket-feedback'
export type {
  StudioTicketFeedbackEvent as OrganizationTaskFeedbackEvent,
  StudioTicketFeedbackRoute as OrganizationTaskFeedbackRoute
} from './studio-ticket-feedback'

/** Legacy grant scope. Ticket-backed departmental dispatch separately uses appointment + open ticket (user 11-07). */
export const OrganizationTaskPolicySchema = z
  .object({
    projectId: id,
    coordinatorRoleId: id,
    executorRoleIds: z.array(id).min(1).max(50),
    reviewerRoleIds: z.array(id).min(1).max(50),
    feedbackRoutes: z.array(OrganizationTaskFeedbackRouteSchema).min(1).max(20).optional(),
    /** Optional operator budget; absent authorizes ongoing work until revoked. */
    maxTasks: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional(),
    maxRework: z.number().int().min(0).max(2)
  })
  .strict()
export type OrganizationTaskPolicy = z.infer<typeof OrganizationTaskPolicySchema>

/** Immutable admission evidence stored with the existing workflow review intent. */
export const OrganizationTaskAdmissionSchema = z
  .object({
    grantId: z.string().trim().min(1).max(240),
    grantVersion: z.string().trim().min(1).max(240),
    projectId: id,
    directoryRevision: z.number().int().nonnegative(),
    coordinatorRoleId: id,
    executorRoleId: id,
    reviewerRoleId: id,
    feedbackRoutes: z
      .array(
        z
          .object({
            id,
            event: OrganizationTaskFeedbackEventSchema,
            includeSupervisor: z.boolean().optional(),
            afterSeconds: z.number().int().min(1).max(604800).optional(),
            targets: z
              .array(
                z.object({ roleId: id, agentId: id.nullable(), reason: id.optional() }).strict()
              )
              .max(50)
          })
          .strict()
      )
      .min(1)
      .max(20)
      .optional(),
    requestHash: z.string().regex(/^sha256:[a-f0-9]{64}$/)
  })
  .strict()
export type OrganizationTaskAdmission = z.infer<typeof OrganizationTaskAdmissionSchema>

export const OrganizationTaskCreateSchema = z
  .object({
    grantId: z.string().trim().min(1).max(240),
    executorRoleId: id,
    /** Omit to let Studio pick an allowed post on a different system from the executor. */
    reviewerRoleId: id.optional(),
    title: z.string().trim().min(1).max(200),
    prompt: z.string().trim().min(1).max(10000),
    reviewCriteria: z.string().trim().min(1).max(10000),
    maxRework: z.number().int().min(0).max(2).default(2),
    idempotencyKey: z.string().trim().min(1).max(200)
  })
  .strict()
