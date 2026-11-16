import { z } from 'zod'

const commit = z.string().regex(/^[a-f0-9]{40}$/)
export const easelUpstreamCheckSchema = z
  .object({
    checkedAt: z.iso.datetime({ offset: true }),
    state: z.enum(['latest', 'behind', 'failed']),
    from: commit.nullable(),
    to: commit.nullable(),
    behind: z.number().int().nonnegative().nullable(),
    error: z.string().max(2000).nullable()
  })
  .strict()
export type EaselUpstreamCheck = z.infer<typeof easelUpstreamCheckSchema>
export const easelUpstreamVersionSchema = z
  .object({
    commit,
    committedAt: z.iso.datetime({ offset: true }).nullable(),
    lastCheck: easelUpstreamCheckSchema.nullable()
  })
  .strict()
export const EASEL_UPSTREAM_CHECK_KEY = 'easel.upstream.lastCheck'
