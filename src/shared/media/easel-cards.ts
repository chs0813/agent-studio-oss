import { z } from 'zod'

export const easelCardStyleSchema = z.enum([
  'swiss',
  'editorial',
  'chinese-ink',
  'cream',
  'dopamine',
  'luxe',
  'journal',
  'terminal',
  'botanical'
])
const comparisonSizeSchema = z.enum(['xiaohongshu', 'weibo', 'wechat', 'auto'])
function validateSize(
  fields: { mode: string; variant?: string; size?: string },
  ctx: z.RefinementCtx
): void {
  if (fields.mode === 'render' && fields.variant !== 'comparison' && fields.size !== undefined) {
    ctx.addIssue({
      code: 'custom',
      path: ['size'],
      message: 'Size is supported only for comparison cards'
    })
  }
}
const renderFields = {
  mode: z.literal('render'),
  variant: z.enum(['quote', 'xiaohongshu', 'poster', 'comparison']),
  size: comparisonSizeSchema.optional(),
  inputPath: z.string().min(1).max(4000),
  outputDirectory: z.string().min(1).max(4000),
  style: easelCardStyleSchema,
  scale: z.union([z.literal(1), z.literal(2)]).default(2)
}
const auditFields = {
  mode: z.literal('audit'),
  inputPaths: z.array(z.string().min(1).max(4000)).min(1).max(9)
}
export const easelCardsInputSchema = z
  .discriminatedUnion('mode', [z.object(renderFields).strict(), z.object(auditFields).strict()])
  .superRefine(validateSize)
export const easelCardsWriteSchema = z
  .discriminatedUnion('mode', [
    z.object({ operation: z.literal('cards.run'), ...renderFields }).strict(),
    z.object({ operation: z.literal('cards.run'), ...auditFields }).strict()
  ])
  .superRefine(validateSize)
const fraction = z.number().min(0).max(1)
export const easelCardAuditSchema = z
  .object({
    file: z.string(),
    size: z.string().regex(/^\d+x\d+$/),
    bg: z.array(z.number().int().min(0).max(255)).length(3),
    span: fraction,
    bottom_dead: fraction,
    max_gap: fraction,
    fill: fraction,
    bands: z.array(fraction).length(4),
    pass: z.boolean(),
    problems: z.array(z.string())
  })
  .strict()
export const easelCardsResultSchema = z
  .object({
    kind: z.literal('cards'),
    mode: z.enum(['render', 'audit']),
    status: z.enum(['passed', 'rejected']),
    variant: z.enum(['quote', 'xiaohongshu', 'poster', 'comparison']).optional(),
    style: easelCardStyleSchema.optional(),
    size: comparisonSizeSchema.optional(),
    inputPath: z.string().optional(),
    inputSha256: z
      .string()
      .regex(/^sha256:[a-f0-9]{64}$/)
      .optional(),
    audits: z.array(easelCardAuditSchema).min(1).max(9),
    diagnostics: z.string().optional(),
    artifacts: z
      .array(
        z
          .object({
            path: z.string(),
            sha256: z.string().regex(/^sha256:[a-f0-9]{64}$/),
            bytes: z.number().int().positive(),
            mediaType: z.enum(['image/png', 'application/json'])
          })
          .strict()
      )
      .max(10)
  })
  .strict()
