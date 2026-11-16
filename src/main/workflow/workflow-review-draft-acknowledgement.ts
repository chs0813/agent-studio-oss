import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import {
  WorkflowReviewDraftReferenceSchema,
  WorkflowReviewReportSchema
} from '../../shared/agent-studio/workflow-review-draft-reference'

/** Legacy exact echoes remain supported. A digest acknowledgement is explicitly opted into. */
export function workflowReviewDraftAcknowledged(received: unknown, draft: unknown): boolean {
  if (isDeepStrictEqual(received, draft)) {
    return true
  }
  const reference = WorkflowReviewDraftReferenceSchema.safeParse(received)
  const report = WorkflowReviewReportSchema.safeParse(draft)
  if (!reference.success || !report.success) {
    return false
  }
  const { title, body, artifactPath, draftSha256 } = report.data
  const expected = `sha256:${createHash('sha256')
    .update(JSON.stringify({ title, body, artifactPath }), 'utf8')
    .digest('hex')}`
  return draftSha256 === expected && reference.data.sha256 === expected
}
