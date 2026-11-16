import { z } from 'zod'

export const easelMigrationIdSchema = z.string().regex(/^[a-f0-9]{64}$/)
const summary = z
  .object({
    id: easelMigrationIdSchema,
    state: z.enum(['prepared', 'applying', 'applied', 'rolling_back', 'rolled_back']),
    source: z.string(),
    createdAt: z.string(),
    counts: z
      .object({
        new: z.number().int().nonnegative(),
        reuse: z.number().int().nonnegative(),
        conflict: z.number().int().nonnegative()
      })
      .strict()
  })
  .strict()
const paging = {
  total: z.number().int().nonnegative(),
  nextOffset: z.number().int().nonnegative().nullable()
}
export const easelMigrationResultSchema = z
  .object({
    kind: z.literal('migration'),
    entry: summary,
    items: z.array(
      z
        .object({
          category: z.enum(['profiles', 'templates', 'assets', 'schedule', 'ideas']),
          name: z.string(),
          sourcePath: z.string(),
          sourcePaths: z.array(z.string()),
          targetPath: z.string(),
          action: z.enum(['new', 'reuse', 'conflict']),
          reason: z.string().nullable()
        })
        .strict()
    ),
    ...paging
  })
  .strict()
export const easelMigrationListSchema = z
  .object({ kind: z.literal('migrations'), items: z.array(summary), ...paging })
  .strict()
