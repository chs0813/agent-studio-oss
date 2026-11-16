import { z } from 'zod'

const platform = z.enum(['weibo', 'douyin', 'zhihu', 'bilibili', 'baidu', 'toutiao', 'rednote'])
const selection = { platform, title: z.string().min(1).max(16000) }
export const easelOpenTrendSourceSchema = z
  .object({ ...selection, which: z.enum(['story', 'hotlist']) })
  .strict()
export const easelTrendsReadSchemas = [
  z.object({ operation: z.literal('trends.get'), ...selection }).strict(),
  z
    .object({
      operation: z.literal('trends.list'),
      platforms: z.string().max(200).default('weibo,douyin,zhihu'),
      limit: z.number().int().default(12)
    })
    .strict(),
  z
    .object({
      operation: z.literal('trends.prepare'),
      ...selection,
      profile: z.string().min(1).max(180).optional()
    })
    .strict()
] as const
export const easelTrendsWriteSchema = z
  .object({ operation: z.literal('trends.saveIdea'), ...selection })
  .strict()
export const easelTrendsResultSchema = z
  .object({
    kind: z.literal('trends'),
    updated: z.number().int().nonnegative(),
    trends: z.array(
      z
        .object({
          platform,
          label: z.string(),
          items: z.array(
            z.object({ title: z.string(), hot: z.string(), url: z.string() }).strict()
          ),
          sourceUrl: z.string().nullable(),
          fetchedAt: z.number().nonnegative().nullable(),
          availability: z.enum(['live', 'cached', 'stale', 'unavailable']),
          errors: z.array(z.object({ sourceUrl: z.string(), message: z.string() }).strict())
        })
        .strict()
    )
  })
  .strict()

export const easelTrendResultSchema = z
  .object({
    kind: z.literal('trend'),
    entry: z
      .object({
        platform,
        label: z.string(),
        title: z.string(),
        hot: z.string(),
        url: z.string(),
        sourceUrl: z.string(),
        fetchedAt: z.number().nonnegative(),
        stale: z.boolean()
      })
      .strict()
  })
  .strict()
