import { z } from 'zod'

const id = z.string().regex(/^[a-f0-9]{32}$/)
const selection = { id }
const profile = z.enum(['creator', 'tech_digital', 'business', 'ai', 'topics'])
export const easelOpenNewsSourceSchema = z
  .object({ ...selection, which: z.enum(['story', 'source']) })
  .strict()
export const easelNewsReadSchemas = [
  z.object({ operation: z.literal('news.catalog') }).strict(),
  z.object({ operation: z.literal('news.latest') }).strict(),
  z.object({ operation: z.literal('news.get'), ...selection }).strict(),
  z
    .object({
      operation: z.literal('news.prepare'),
      ...selection,
      profile: z.string().min(1).max(180).optional()
    })
    .strict()
] as const
export const easelNewsWriteSchemas = [
  z
    .object({
      operation: z.literal('news.fetch'),
      mode: z.enum(['sources', 'briefing']).default('sources'),
      sources: z.string().min(1).max(500).default('all'),
      limit: z.number().int().min(1).max(30).default(10),
      keyword: z.string().max(1000).default(''),
      deep: z.boolean().default(false),
      briefingProfile: profile.default('creator')
    })
    .strict(),
  z.object({ operation: z.literal('news.enrich'), ids: z.array(id).min(1).max(20) }).strict(),
  z.object({ operation: z.literal('news.saveIdea'), ...selection }).strict(),
  z.object({ operation: z.literal('news.export') }).strict()
] as const
const entry = z
  .object({
    id,
    data: z.record(z.string(), z.json()),
    sourceKey: z.string(),
    sourceUrl: z.string(),
    resolvedUrl: z.string(),
    fetchedAt: z.number().int().nonnegative(),
    bodyStatus: z.enum(['not_requested', 'live', 'stale', 'unavailable']),
    bodyError: z.string(),
    bodyFetchedAt: z.number().int().nonnegative().nullable(),
    bodySourceUrl: z.string()
  })
  .strict()
export const easelNewsResultSchemas = [
  z
    .object({
      kind: z.literal('news_catalog'),
      sources: z.array(
        z
          .object({ key: z.string(), name: z.string(), url: z.string(), domain: z.string() })
          .strict()
      ),
      profiles: z.array(z.object({ key: profile, sections: z.array(z.string()) }).strict())
    })
    .strict(),
  z
    .object({
      kind: z.literal('news_digest'),
      updated: z.number().int().nonnegative().nullable(),
      mode: z.enum(['sources', 'briefing']),
      query: z
        .object({
          sources: z.string(),
          limit: z.number().int(),
          keyword: z.string(),
          deep: z.boolean(),
          briefingProfile: profile
        })
        .strict(),
      groups: z.array(
        z.object({ name: z.string(), enrich: z.boolean(), items: z.array(entry) }).strict()
      ),
      sources: z.array(
        z
          .object({
            sourceKey: z.string(),
            matchedItems: z.number().int().nonnegative(),
            url: z.string(),
            resolvedUrl: z.string(),
            fetchedAt: z.number().int().nonnegative(),
            error: z.string()
          })
          .strict()
      )
    })
    .strict(),
  z.object({ kind: z.literal('news_item'), entry }).strict(),
  z
    .object({
      kind: z.literal('news_export'),
      files: z.array(
        z
          .object({
            path: z.string(),
            byteLength: z.number().int().nonnegative(),
            sha256: z.string().regex(/^sha256:[a-f0-9]{64}$/)
          })
          .strict()
      )
    })
    .strict()
] as const
