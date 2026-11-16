import {
  StudioKnowledgeMetadataSchema,
  StudioKnowledgeSnapshotSchema
} from './studio-knowledge-approval'
import { z } from 'zod'

export const studioKnowledgeEntrySchema = z
  .object({
    id: z.string().min(1),
    title: z.string(),
    type: z.string(),
    status: z.string(),
    summary: z.string().default(''),
    body: z.string().optional(),
    link: z.string().optional(),
    scope: z.string().default(''),
    systems: z.array(z.string()).default([]),
    topics: z.array(z.string()).default([]),
    evidence_count: z.number().optional(),
    updated: z.string().optional(),
    source_metadata: z.record(z.string(), z.unknown()).optional(),
    source_revision: z.string().optional(),
    review_revision: z.string().optional(),
    review_reasons: z
      .array(z.enum(['candidate', 'expired', 'negative_feedback', 'use_unconfirmed']))
      .max(3)
      .optional()
  })
  .passthrough()
export const studioKnowledgeListSchema = z.object({
  items: z.array(studioKnowledgeEntrySchema),
  cursor: z.string().nullable().default(null)
})
export const studioKnowledgeReviewEntrySchema = studioKnowledgeEntrySchema
  .extend({
    body: StudioKnowledgeSnapshotSchema.shape.body,
    source_metadata: StudioKnowledgeMetadataSchema,
    source_revision: z.string().regex(/^[a-f0-9]{64}$/)
  })
  .refine((entry) => entry.id === entry.source_metadata.id)
  .refine((entry) => entry.status !== 'active' || !entry.review_reasons?.includes('candidate'))
export const studioKnowledgeReviewListSchema = studioKnowledgeListSchema.extend({
  items: z.array(studioKnowledgeReviewEntrySchema)
})
const health = z.object({ status: z.string() })
export const studioKnowledgeStatsSchema = z.object({
  as_of: z.string(),
  window: z.string(),
  health: z.object({ daily: health, distill: health, index: health, database_bytes: z.number() }),
  knowledge: z.object({
    pending: z.number(),
    oldest_pending_days: z.number().nullable(),
    new_candidates_this_week: z.number().nullable(),
    approved_this_week: z.number(),
    retired_this_week: z.number()
  }),
  usage: z.object({
    delivered: z.number(),
    used: z.number(),
    reference_rate: z.number().nullable(),
    status: z.string()
  }),
  systems: z.array(
    z.object({
      system: z.string(),
      status: z.string(),
      events_24h: z.number(),
      events_7d: z.number(),
      last_event_at: z.string().nullable()
    })
  )
})
const filters = z
  .object({
    type: z.string().min(1).optional(),
    status: z.string().min(1).optional(),
    scope: z.string().min(1).optional(),
    system: z.string().min(1).optional()
  })
  .strict()
export const studioKnowledgeReadSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('reviews'),
      limit: z.number().int().min(1).max(100).default(40),
      cursor: z.string().min(1).optional()
    })
    .strict(),
  z
    .object({
      kind: z.literal('knowledge'),
      filters: filters.default({}),
      query: z.string().min(1).optional(),
      limit: z.number().int().min(1).max(100).default(40),
      cursor: z.string().min(1).optional()
    })
    .strict(),
  z
    .object({ kind: z.literal('stats'), window: z.enum(['24h', '7d', '14d']).default('7d') })
    .strict()
])
export type StudioKnowledgeEntry = z.infer<typeof studioKnowledgeEntrySchema>
export type StudioKnowledgeList = z.infer<typeof studioKnowledgeListSchema>
export type StudioKnowledgeStats = z.infer<typeof studioKnowledgeStatsSchema>
export type StudioKnowledgeRead = z.input<typeof studioKnowledgeReadSchema>
export type StudioKnowledgeReply =
  | { ok: true; kind: 'reviews' | 'knowledge'; value: StudioKnowledgeList }
  | { ok: true; kind: 'stats'; value: StudioKnowledgeStats }
  | { ok: false; error: 'timeout' | 'empty' | 'unavailable' | 'invalid' }
export type StudioKnowledgeApprovalRequest = {
  knowledgeId: string
  status: 'active' | 'retired'
  sourceSnapshot?: StudioKnowledgeEntry
  sourceRevision?: string
  reviewRevision?: string
  body?: string
}
export type StudioKnowledgeApproval = (request: StudioKnowledgeApprovalRequest) => Promise<void>
export type StudioKnowledgeApi = {
  read: (input: StudioKnowledgeRead) => Promise<StudioKnowledgeReply>
}

export const studioKnowledgeUnavailableReply = { ok: false, error: 'unavailable' } as const

/** Native detail is injected by the original host/loader; previews may omit it. */
export type StudioKnowledgeProvider = {
  read: StudioKnowledgeApi['read']
  loadDetail?: (knowledgeId: string) => Promise<unknown>
}
