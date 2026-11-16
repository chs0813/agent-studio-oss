import { z } from 'zod'
import { outputPath } from './easel-output-directory'

export const EASEL_OUTPUT_MEDIA_MAX_BYTES = 64 * 1024 * 1024
export const EASEL_OUTPUT_MEDIA_CHUNK_BYTES = 128 * 1024
export const easelOutputMediaRequestSchema = z
  .object({
    operation: z.literal('outputs.media'),
    path: outputPath,
    offset: z.number().int().nonnegative().max(EASEL_OUTPUT_MEDIA_MAX_BYTES).default(0),
    version: z.string().min(1).max(256).optional()
  })
  .strict()
export const easelOutputMediaResultSchema = z
  .object({
    kind: z.literal('output_media'),
    path: outputPath,
    offset: z.number().int().nonnegative(),
    version: z.string(),
    mimeType: z.string(),
    totalBytes: z.number().int().nonnegative().max(EASEL_OUTPUT_MEDIA_MAX_BYTES),
    contentBase64: z.string().max(Math.ceil(EASEL_OUTPUT_MEDIA_CHUNK_BYTES / 3) * 4),
    bytesRead: z.number().int().nonnegative().max(EASEL_OUTPUT_MEDIA_CHUNK_BYTES),
    eof: z.boolean()
  })
  .strict()
export type EaselOutputMediaRequest = z.infer<typeof easelOutputMediaRequestSchema>
export type EaselOutputMediaValue = z.infer<typeof easelOutputMediaResultSchema>
