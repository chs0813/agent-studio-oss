import { z } from 'zod'

const fields = z.object({
  operation: z.literal('infographic.render'),
  inputPath: z.string().min(1).max(4000),
  outputPath: z.string().min(1).max(4000),
  title: z.string().max(1000).optional(),
  width: z.number().int().min(200).max(1920).optional(),
  height: z.number().int().min(128).max(1920).optional()
})
const staticWrite = fields
  .extend({ mode: z.literal('static'), svg: z.boolean().default(false) })
  .strict()
const gifWrite = fields
  .extend({
    mode: z.literal('gif'),
    chart: z.enum(['bar-race', 'count-up', 'progress', 'line-grow']),
    fps: z.number().int().min(1).max(30).default(20),
    duration: z.number().min(0.2).max(10).default(4),
    style: z.enum(['ring', 'bar']).default('ring'),
    topN: z.number().int().min(1).max(100).default(10)
  })
  .strict()
export const easelInfographicWriteSchema = z.discriminatedUnion('mode', [staticWrite, gifWrite])
export const easelInfographicInputSchema = z.discriminatedUnion('mode', [
  staticWrite.omit({ operation: true }),
  gifWrite.omit({ operation: true })
])
const sha = z.string().regex(/^sha256:[a-f0-9]{64}$/)
export const easelInfographicResultSchema = z
  .object({
    kind: z.literal('infographic_export'),
    mode: z.enum(['static', 'gif']),
    inputPath: z.string(),
    inputSha256: sha,
    requiresNetwork: z.boolean(),
    files: z
      .array(
        z
          .object({
            path: z.string(),
            byteLength: z.number().int().nonnegative(),
            sha256: sha,
            mediaType: z.enum(['text/html', 'image/svg+xml', 'image/gif'])
          })
          .strict()
      )
      .min(1)
      .max(2),
    animation: z
      .object({
        width: z.number().int().positive(),
        height: z.number().int().positive(),
        frames: z.number().int().positive(),
        durationMs: z.number().int().nonnegative(),
        loop: z.number().int().nonnegative()
      })
      .strict()
      .optional()
  })
  .strict()
