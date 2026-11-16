import { z } from 'zod'
import { ArtifactRefSchema } from './collaboration-kernel-types'
import {
  WorkflowReviewArtifactAuthoritySchema,
  WorkflowReviewParticipantsSchema,
  WorkflowReviewRunBindingSchema
} from './workflow-review-contract'

const id = z
  .string()
  .min(1)
  .max(240)
  .refine((value) => value === value.trim())

/** Main supplies verified evidence; this schema is not an authentication boundary. */
export const WorkflowReviewNativePromotionSchema = z
  .object({
    intentId: id,
    workflowRunId: id,
    workflowBinding: WorkflowReviewRunBindingSchema,
    participants: WorkflowReviewParticipantsSchema,
    draftRefId: id,
    /**
     * The accepted version's file identity, present only on an accept. Main resolves it from the
     * executor node the draft value ref belongs to; absent when no single studio_file can be bound,
     * so an unprovable artifact is written as absent rather than guessed.
     */
    acceptedArtifact: ArtifactRefSchema.optional(),
    /**
     * The host + approved root the accepted file must be read from; present only alongside
     * acceptedArtifact on an accept. Main resolves it from the accepting agent's workspace root.
     */
    acceptedArtifactAuthority: WorkflowReviewArtifactAuthoritySchema.optional(),
    reviewRefId: id,
    decision: z.enum(['accept', 'rework']),
    transitionedAt: z.iso.datetime({ offset: true })
  })
  .strict()
export type WorkflowReviewNativePromotion = z.infer<typeof WorkflowReviewNativePromotionSchema>
