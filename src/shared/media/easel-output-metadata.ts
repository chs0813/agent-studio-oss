import { z } from 'zod'

export const easelOutputProjectRequestSchema = z
  .object({ operation: z.literal('assets.project'), id: z.string().regex(/^[a-f0-9]{32}$/) })
  .strict()

export const easelOutputProjectMetadataSchema = z
  .object({
    path: z.string(),
    title: z.string().optional(),
    summary: z.string().optional(),
    platform: z.string().optional(),
    kind: z.string().optional(),
    status: z.string().optional(),
    tags: z.array(z.string()).optional(),
    deliverables: z.array(z.string()).optional(),
    cover: z.string().optional(),
    deliverablePaths: z.array(z.string())
  })
  .strict()
