import { z } from 'zod'
import { OrganizationTaskCreateSchema } from './studio-organization-task'
import { OrganizationTaskReportSchema } from './organization-task-report'
import { FrozenNativeSessionBindingSchema } from './native-session-preparation-schema'

const id = z.string().trim().min(1).max(240)
export const TicketMemberTaskCreateSchema = OrganizationTaskCreateSchema.omit({ grantId: true })
  .extend({ ticketId: id })
  .strict()
export const TicketMemberTaskAdmissionSchema = z
  .object({
    ticketId: id,
    unitId: id,
    mode: z.enum(['lead_review', 'native_review']),
    executorRoleId: id,
    reviewerRoleId: id.optional(),
    requestHash: z.string().regex(/^sha256:[a-f0-9]{64}$/)
  })
  .strict()
export const TicketMemberTaskResultSchema = z.object({
  title: z.string(),
  body: z.string(),
  artifactPath: z.string(),
  report: OrganizationTaskReportSchema,
  branch: z.string().min(1),
  commit: z.string().min(1),
  tests: z.string().min(1)
})
export const TicketMemberTaskDecisionSchema = z
  .object({
    taskId: id,
    round: z.number().int().min(0).max(2),
    verdict: z.enum(['accept', 'rework', 'cancel']),
    note: z.string().trim().min(1).max(10000),
    agentId: id,
    at: z.iso.datetime({ offset: true })
  })
  .strict()
export const TicketMemberStallKindSchema = z.enum(['not_started', 'unverifiable', 'no_progress'])
export type TicketMemberStallKind = z.infer<typeof TicketMemberStallKindSchema>
export const TicketMemberTaskStateSchema = z
  .object({
    phase: z.enum([
      'running',
      'waiting_followup',
      'awaiting_lead',
      'accepted',
      'returned',
      'cancelled',
      'failed'
    ]),
    result: z.object({ refId: id, value: TicketMemberTaskResultSchema }).strict().optional(),
    failureReason: z.string().min(1).max(240).optional(),
    stallNotices: z.array(TicketMemberStallKindSchema).max(3).optional(),
    feedbackDelivery: z.object({ roomId: id, eventId: id }).strict().optional(),
    initialResult: z.object({ refId: id, value: TicketMemberTaskResultSchema }).strict().optional(),
    directMessages: z
      .array(
        z
          .object({
            dmId: z.string().min(1),
            status: z.string().min(1),
            errorCode: z.string().nullable()
          })
          .strict()
      )
      .optional(),
    notes: z
      .array(
        z
          .object({
            id,
            text: z.string().min(1).max(10000),
            sender: FrozenNativeSessionBindingSchema,
            direction: z.enum(['executor', 'lead']),
            createdAt: z.iso.datetime({ offset: true }),
            status: z.enum(['pending', 'submitting', 'unknown', 'sent', 'cancelled']),
            notificationId: id.optional(),
            deliveryId: id.optional(),
            roomId: id.optional(),
            reason: z.string().optional()
          })
          .strict()
      )
      .optional(),
    followups: z
      .array(
        z
          .object({
            queueItemId: id,
            noteIds: z.array(id),
            createdAt: z.iso.datetime({ offset: true }),
            kind: z.enum(['execute', 'review']),
            status: z.enum(['queued', 'completed', 'failed', 'superseded']),
            resultRefId: id.optional(),
            errorCode: z.string().optional(),
            draftRefId: id.optional()
          })
          .strict()
      )
      .optional(),
    review: z
      .object({
        refId: id,
        verdict: z.enum(['accept', 'rework']),
        reasons: z.string().optional(),
        draftRefId: id.optional(),
        queueItemId: id.optional()
      })
      .strict()
      .optional(),
    decision: TicketMemberTaskDecisionSchema.optional()
  })
  .strict()
export const TicketMemberTaskReviewSchema = z
  .object({
    contractId: id,
    round: z.number().int().min(0).max(2),
    verdict: z.enum(['accept', 'rework', 'cancel']),
    note: z.string().trim().min(1).max(10000)
  })
  .strict()
export type TicketMemberTaskAdmission = z.infer<typeof TicketMemberTaskAdmissionSchema>
export type TicketMemberTaskState = z.infer<typeof TicketMemberTaskStateSchema>
export const TicketMemberTaskMessageSchema = z
  .object({ contractId: id, text: z.string().trim().min(1).max(10000), idempotencyKey: id })
  .strict()
