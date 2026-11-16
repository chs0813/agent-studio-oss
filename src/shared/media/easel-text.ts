import { z } from 'zod'

const metric = z.enum(['social_count', 'cjk_chars', 'no_space_chars', 'total_chars'])
const input = {
  text: z.string().max(100000).optional(),
  path: z.string().min(1).max(4000).optional()
}
const exactlyOneInput = (value: { text?: string; path?: string }) =>
  (value.text !== undefined) !== (value.path !== undefined)
export const easelTextReadSchemas = [
  z
    .object({ operation: z.literal('text.count'), ...input })
    .strict()
    .refine(exactlyOneInput),
  z
    .object({
      operation: z.literal('text.check'),
      ...input,
      target: z.number().int().min(0).max(1000000),
      tolerance: z.number().min(0).max(1).default(0.05),
      metric: metric.default('social_count')
    })
    .strict()
    .refine(exactlyOneInput)
] as const
const integer = z.number().int().nonnegative()
const stats = z
  .object({
    cjk_chars: integer,
    en_words: integer,
    num_groups: integer,
    punct: integer,
    total_chars: integer,
    no_space_chars: integer,
    social_count: integer
  })
  .strict()
export const easelTextResultSchemas = [
  z.object({ kind: z.literal('text_count'), stats, lines: integer }).strict(),
  z
    .object({
      kind: z.literal('text_check'),
      lines: integer,
      exitCode: z.union([z.literal(0), z.literal(1)]),
      check: z
        .object({
          pass: z.boolean(),
          status: z.enum(['ok', 'under', 'over']),
          metric,
          target: integer,
          tolerance: z.number(),
          range: z.tuple([z.number().int(), z.number().int()]),
          actual: integer,
          adjust: integer,
          advice: z.string(),
          stats
        })
        .strict()
    })
    .strict()
] as const
