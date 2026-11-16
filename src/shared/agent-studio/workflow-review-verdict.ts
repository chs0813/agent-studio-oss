import { z } from 'zod'

/**
 * The reviewer's structured verdict. `reasons` is required only when the decision is a rework: a
 * rework with no reasons cannot be turned into a bound round input for the next executor round, so
 * a reasons-less rework is refused here rather than silently becoming an unbound retry.
 *
 * Why `reasons` accepts a list as well as a string: a real reviewer asked to "write out the missing
 * requirements" naturally returns them as an array of lines. Refusing that shape would reject a
 * genuine verdict over its formatting, so both are accepted and main normalizes to one string when
 * it builds the next round's input.
 */
const ReasonsSchema = z.union([
  z.string().min(1).max(10_000),
  z.array(z.string().min(1).max(10_000)).min(1).max(50)
])

export const WorkflowReviewVerdictSchema = z
  .object({
    decision: z.enum(['accept', 'rework']),
    receivedDraft: z.unknown(),
    reasons: ReasonsSchema.optional()
  })
  .strict()
  .superRefine((verdict, context) => {
    if (verdict.decision === 'rework' && verdict.reasons === undefined) {
      context.addIssue({
        code: 'custom',
        path: ['reasons'],
        message: 'workflow_review_verdict_reasons_required'
      })
    }
    if (verdict.decision === 'accept' && verdict.reasons !== undefined) {
      context.addIssue({
        code: 'custom',
        path: ['reasons'],
        message: 'workflow_review_verdict_reasons_unexpected'
      })
    }
  })
export type WorkflowReviewVerdict = z.infer<typeof WorkflowReviewVerdictSchema>

/** The single text form main persists as the next round's bound input. */
export function workflowReviewVerdictReasons(verdict: WorkflowReviewVerdict): string | null {
  const reasons = verdict.reasons
  if (reasons === undefined) {
    return null
  }
  return Array.isArray(reasons) ? reasons.join('\n') : reasons
}
