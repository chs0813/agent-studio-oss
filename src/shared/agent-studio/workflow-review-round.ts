import { z } from 'zod'

const id = z
  .string()
  .min(1)
  .max(240)
  .refine((value) => value === value.trim())
export const WorkflowReviewRoundNumberSchema = z.number().int().min(0).max(2)

/** Host-derived evidence; parsing it is not caller authentication. */
export const WorkflowReviewRoundCoordinatorSchema = z
  .object({
    roomId: id,
    agentId: id,
    provider: id,
    sessionId: id,
    turnId: id,
    callId: id,
    wakeId: id,
    eventId: id,
    membershipEpoch: z.number().int().nonnegative(),
    capabilityEpoch: z.number().int().nonnegative(),
    claimId: id,
    ownerRef: z.string().regex(/^native-owner:v1:[a-f0-9]{64}$/),
    grantId: id,
    grantVersion: id
  })
  .strict()

export const WorkflowReviewRoundReservationRequestSchema = z
  .object({
    contractId: id,
    round: WorkflowReviewRoundNumberSchema,
    workflowRunId: id,
    correlationId: id,
    idempotencyKey: id,
    expectedDraftRefId: id.optional(),
    coordinator: WorkflowReviewRoundCoordinatorSchema,
    definition: z
      .object({
        workflowId: id,
        definitionVersion: z.number().int().positive(),
        executionPlanHash: z.string().regex(/^sha256:[a-f0-9]{64}$/)
      })
      .strict(),
    createdAt: z.iso.datetime({ offset: true })
  })
  .strict()
  .superRefine((input, context) => {
    if (input.round > 0 !== (input.expectedDraftRefId !== undefined)) {
      context.addIssue({
        code: 'custom',
        path: ['expectedDraftRefId'],
        message:
          input.round > 0
            ? 'workflow_review_round_draft_required'
            : 'workflow_review_round_unexpected_draft'
      })
    }
  })

export type WorkflowReviewRoundReservation = z.infer<
  typeof WorkflowReviewRoundReservationRequestSchema
>
