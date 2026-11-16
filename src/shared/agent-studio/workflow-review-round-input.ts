import { z } from 'zod'

const id = z.string().min(1).max(240)
const sha256 = z.string().regex(/^sha256:[a-f0-9]{64}$/)

/**
 * The value a rework-round executor receives through its round-scoped input binding.
 *
 * Why the draft is carried by reference and hash rather than as a second copy of the bytes: the
 * executor must revise exactly the immutable draft the reviewer read, so the binding names that
 * draft's durable reference and its content hash instead of restating its content. `reasons` is
 * derived text, but it is only ever produced by main from the verified review record named by
 * `reviewRefId` — never assembled by the coordinator.
 *
 * Why every field but `round` is nullable: round 0 has no predecessor, and the *same* published
 * definition runs both round 0 and every rework round (the frozen definition/plan hash), so the
 * neutral round-0 value is the one shape with all predecessor fields absent.
 */
export const WorkflowReviewRoundInputSchema = z
  .object({
    round: z.number().int().min(0).max(2),
    previousDraftRefId: id.nullable(),
    previousDraftSha256: sha256.nullable(),
    reviewRefId: id.nullable(),
    decision: z.literal('rework').nullable(),
    reasons: z.string().max(10_000).nullable()
  })
  .strict()
  .superRefine((value, context) => {
    const predecessor = [
      value.previousDraftRefId,
      value.previousDraftSha256,
      value.reviewRefId,
      value.decision,
      value.reasons
    ]
    // A rework round without a bound predecessor would let the executor run on an unbound,
    // coordinator-shaped prompt, which is exactly the gap this binding closes.
    const complete = predecessor.every((entry) => entry !== null)
    const empty = predecessor.every((entry) => entry === null)
    if (value.round === 0 ? !empty : !complete) {
      context.addIssue({
        code: 'custom',
        message:
          value.round === 0
            ? 'workflow_review_round_input_unexpected_predecessor'
            : 'workflow_review_round_input_predecessor_required'
      })
    }
  })
export type WorkflowReviewRoundInput = z.infer<typeof WorkflowReviewRoundInputSchema>

/** The neutral round-0 value: the frozen graph runs once for the first round too. */
export function workflowReviewInitialRoundInput(): WorkflowReviewRoundInput {
  return {
    round: 0,
    previousDraftRefId: null,
    previousDraftSha256: null,
    reviewRefId: null,
    decision: null,
    reasons: null
  }
}
