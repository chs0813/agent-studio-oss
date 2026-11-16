import { z } from 'zod'

const Sha256Schema = z.string().regex(/^sha256:[a-f0-9]{64}$/)

export const WORKFLOW_REVIEW_DRAFT_REFERENCE_JSON_SCHEMA = {
  type: 'object',
  required: ['kind', 'sha256'],
  additionalProperties: false,
  properties: {
    kind: { type: 'string', enum: ['workflow_report_sha256'] },
    sha256: { type: 'string', pattern: '^sha256:[a-f0-9]{64}$' }
  }
}

/** Optional acknowledgement for a report whose full content remains in the bound reviewer input. */
export const WorkflowReviewDraftReferenceSchema = z
  .object({ kind: z.literal('workflow_report_sha256'), sha256: Sha256Schema })
  .strict()

/** The digest covers UTF-8 compact JSON in exactly title/body/artifactPath order, excluding itself. */
export const WorkflowReviewReportSchema = z
  .object({
    title: z.string(),
    body: z.string(),
    artifactPath: z.string(),
    draftSha256: Sha256Schema
  })
  .strict()
