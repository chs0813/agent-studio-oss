import { z } from 'zod'

const text = z.string().max(16000)
const count = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)
const filters = {
  platform: text.optional(),
  profile: text.optional(),
  since: z.iso.date().optional(),
  until: z.iso.date().optional(),
  keyword: text.optional()
}
export const easelPublishLogRecordRequest = z
  .object({
    operation: z.literal('publish-log.record'),
    platform: text.trim().min(1),
    title: text.trim().min(1),
    sourceDescription: text.trim().min(1),
    url: text.optional(),
    type: text.optional(),
    published_at: text.optional(),
    views: count.optional(),
    likes: count.optional(),
    comments: count.optional(),
    shares: count.optional(),
    skill_source: text.optional(),
    profile: text.optional(),
    persona_score: count.optional(),
    persona_verdict: z.enum(['pass', 'warn']).optional(),
    tags: text.optional(),
    notes: text.optional()
  })
  .strict()
export const easelPublishLogQueryRequest = z
  .object({
    operation: z.literal('publish-log.query'),
    ...filters,
    latest: z.boolean().optional(),
    limit: z.number().int().min(1).max(1000).default(100)
  })
  .strict()
export const easelPublishLogStatRequest = z
  .object({
    operation: z.literal('publish-log.stat'),
    ...filters,
    by: z.enum(['platform', 'type', 'month']).default('platform'),
    min_n: z.number().int().min(1).max(1000).default(10)
  })
  .strict()
export const easelPublishLogResult = z
  .object({
    kind: z.literal('publish_log'),
    operation: z.enum(['publish-log.record', 'publish-log.query', 'publish-log.stat']),
    datasetPath: z.string(),
    datasetSha256: z
      .string()
      .regex(/^sha256:[a-f0-9]{64}$/)
      .nullable(),
    result: z.record(z.string(), z.unknown())
  })
  .strict()
