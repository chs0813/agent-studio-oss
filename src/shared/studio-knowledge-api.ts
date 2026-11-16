import { z } from 'zod'
import type {
  StudioKnowledgeApproval,
  StudioKnowledgeReviewRequest
} from './studio-knowledge-approval'
export type { StudioKnowledgeReviewRequest } from './studio-knowledge-approval'
import type { StudioRuntimeEvent } from './studio-runtime-events'
import type { StudioKnowledgeApi as StudioKnowledgeReadApi } from './studio-knowledge'

export const EvolveResponseSchema = z.discriminatedUnion('ok', [
  z
    .object({
      schema_version: z.literal('evolve-api.v1'),
      ok: z.literal(true),
      result: z.record(z.string(), z.unknown())
    })
    .strict(),
  z
    .object({
      schema_version: z.literal('evolve-api.v1'),
      ok: z.literal(false),
      error: z.object({ code: z.enum(['timeout', 'empty', 'unavailable', 'invalid']) }).strict()
    })
    .strict()
])
export type EvolveResponse = z.infer<typeof EvolveResponseSchema>
export type StudioKnowledgeDetail = Pick<
  StudioKnowledgeApproval,
  'knowledgeId' | 'sourceRevision' | 'snapshot'
>
export type StudioKnowledgeDetailResponse =
  | { ok: true; detail: StudioKnowledgeDetail }
  | { ok: false; error: { code: 'timeout' | 'empty' | 'unavailable' | 'invalid' | 'not_found' } }
export type StudioKnowledgeReviewResponse =
  | { ok: false; error: string }
  | {
      ok: true
      approvalRef: string
      status: 'pending' | 'approved' | 'declined' | 'expired'
      applied: boolean
      result: EvolveResponse | null
    }
export type StudioKnowledgeApi = StudioKnowledgeReadApi & {
  detail: (input: { knowledgeId: string }) => Promise<StudioKnowledgeDetailResponse>
  review: (input: StudioKnowledgeReviewRequest) => Promise<StudioKnowledgeReviewResponse>
}
export type StudioSubscriptionsApi = {
  rotationRecords: (input?: {
    limit?: number
  }) => Promise<{ available: boolean; items: StudioRuntimeEvent[] }>
}
