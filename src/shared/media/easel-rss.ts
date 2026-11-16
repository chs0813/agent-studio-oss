import { z } from 'zod'

const url = z
  .string()
  .max(4096)
  .refine((value) => {
    try {
      const parsed = new URL(value)
      return (
        ['http:', 'https:'].includes(parsed.protocol) &&
        !parsed.username &&
        !parsed.password &&
        !Array.from(value).some((character) => character.charCodeAt(0) < 33 || /\s/.test(character))
      )
    } catch {
      return false
    }
  }, 'Subscription must be an HTTP(S) URL without credentials')
const settings = z
  .object({
    urls: z.array(url).max(50),
    feedFile: z.string().max(4096),
    keyword: z.string().max(1000),
    since: z.number().int().min(0).max(36500),
    limit: z.number().int().min(0).max(5000)
  })
  .strict()
const id = z.string().regex(/^[a-f0-9]{32}$/)
const selection = { id }
export const easelOpenRssSourceSchema = z
  .object({ ...selection, which: z.enum(['story', 'feed']) })
  .strict()
export const easelRssReadSchemas = [
  z.object({ operation: z.literal('rss.settings') }).strict(),
  z.object({ operation: z.literal('rss.latest') }).strict(),
  z.object({ operation: z.literal('rss.get'), ...selection }).strict(),
  z
    .object({
      operation: z.literal('rss.prepare'),
      ...selection,
      profile: z.string().min(1).max(180).optional()
    })
    .strict()
] as const
export const easelRssWriteSchemas = [
  z.object({ operation: z.literal('rss.configure'), ...settings.shape }).strict(),
  z.object({ operation: z.literal('rss.fetch'), ...settings.partial().shape }).strict(),
  z.object({ operation: z.literal('rss.saveIdea'), ...selection }).strict(),
  z
    .object({
      operation: z.literal('rss.export'),
      format: z.enum(['md', 'json']).default('md'),
      outputPath: z.string().min(1).max(4096).optional()
    })
    .strict()
] as const
const item = z
  .object({
    id,
    title: z.string(),
    link: z.string(),
    summary: z.string(),
    published: z.string(),
    feed: z.string(),
    _dt: z.string(),
    sourceUrl: url,
    resolvedUrl: url,
    fetchedAt: z.number().int().nonnegative()
  })
  .strict()
export const easelRssResultSchemas = [
  z.object({ kind: z.literal('rss_settings'), settings }).strict(),
  z
    .object({
      kind: z.literal('rss_digest'),
      updated: z.number().int().nonnegative().nullable(),
      settings,
      count: z.number().int().nonnegative(),
      items: z.array(item),
      sources: z.array(
        z
          .object({
            url,
            resolvedUrl: z.string(),
            title: z.string(),
            fetchedAt: z.number().int().nonnegative(),
            count: z.number().int().nonnegative(),
            error: z.string()
          })
          .strict()
      ),
      markdown: z.string(),
      json: z.string()
    })
    .strict(),
  z.object({ kind: z.literal('rss_item'), entry: item }).strict(),
  z
    .object({
      kind: z.literal('rss_export'),
      path: z.string(),
      byteLength: z.number().int().nonnegative(),
      sha256: z.string().regex(/^sha256:[a-f0-9]{64}$/)
    })
    .strict()
] as const
