import { z } from 'zod'

const text = z.string().trim().min(1).max(16000)

export const imageMemeRequestSchema = z
  .object({
    operation: z.literal('meme'),
    inputPath: z.string().min(1).max(4096),
    outputPath: z.string().min(1).max(4096),
    layout: z.enum(['overlay', 'top-bar', 'bottom-bar']).default('overlay'),
    top: text.optional(),
    bottom: text.optional(),
    caption: text.optional(),
    stroke: z.number().int().nonnegative().max(16384).optional(),
    noUpper: z.boolean().default(false),
    barColor: z.string().trim().min(1).max(64).default('white'),
    textColor: z.string().trim().min(1).max(64).default('black'),
    fontPath: z.string().min(1).max(4096).optional()
  })
  .strict()
  .refine(
    (value) => !!(value.top || value.bottom || (value.layout !== 'overlay' && value.caption)),
    'Provide top or bottom overlay text, or caption/top/bottom for a bar layout'
  )
