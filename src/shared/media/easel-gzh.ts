import { z } from 'zod'

export const easelGzhWriteSchema = z
  .object({
    operation: z.literal('gzh.run'),
    mode: z.enum(['validate', 'preview']),
    inputPath: z.string().min(1).max(4000),
    outputPath: z.string().min(1).max(4000).optional()
  })
  .strict()
  .refine((value) => value.mode === 'validate' || Boolean(value.outputPath), {
    message: 'Preview requires an output path',
    path: ['outputPath']
  })

const integer = z.number().int().nonnegative()
const sha = z.string().regex(/^sha256:[a-f0-9]{64}$/)
export const easelGzhResultSchema = z
  .object({
    kind: z.literal('gzh'),
    mode: z.enum(['validate', 'preview']),
    inputPath: z.string(),
    inputSha256: sha,
    valid: z.boolean(),
    errors: z.array(z.string()),
    warnings: z.array(z.string()),
    spanLeafCount: integer,
    images: integer,
    embeddedImages: integer,
    sourceHashes: z.record(z.string(), sha),
    files: z.array(
      z
        .object({
          path: z.string(),
          byteLength: integer,
          sha256: sha,
          mediaType: z.literal('text/html')
        })
        .strict()
    )
  })
  .strict()
