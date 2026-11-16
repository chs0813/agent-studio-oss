import { z } from 'zod'

export const easelMindmapWriteSchema = z
  .object({
    operation: z.literal('mindmap.render'),
    inputPath: z.string().min(1).max(4000),
    outputPath: z.string().min(1).max(4000),
    title: z.string().max(1000).optional(),
    background: z
      .string()
      .max(80)
      .regex(/^(?:#[a-fA-F0-9]{3,8}|[a-zA-Z]{1,30}|(?:rgb|rgba|hsl|hsla)\([0-9.,%\s+-]+\))$/)
      .default('#ffffff'),
    png: z.boolean().default(false)
  })
  .strict()

const sha = z.string().regex(/^sha256:[a-f0-9]{64}$/)
export const easelMindmapResultSchema = z
  .object({
    kind: z.literal('mindmap_export'),
    inputPath: z.string(),
    inputSha256: sha,
    requiresNetwork: z.literal(true),
    files: z
      .array(
        z
          .object({
            path: z.string(),
            byteLength: z.number().int().nonnegative(),
            sha256: sha,
            mediaType: z.enum(['text/html', 'image/png'])
          })
          .strict()
      )
      .min(1)
      .max(2)
  })
  .strict()
