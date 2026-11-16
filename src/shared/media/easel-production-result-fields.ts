import { z } from 'zod'

export const productionRecordPath = z
  .string()
  .regex(/^outputs\/production-records\/[a-f0-9]{32}\.json$/)
export const productionRawSha = z.string().regex(/^[a-f0-9]{64}$/)
export const productionSourceHashes = z
  .object({ 'persona.py': productionRawSha, 'templates.py': productionRawSha })
  .catchall(productionRawSha)
export const productionArtifact = z
  .object({
    path: z.string().regex(/^outputs\//),
    sha256: z.string().regex(/^sha256:[a-f0-9]{64}$/),
    bytes: z.number().int().positive(),
    mediaType: z.enum(['video/mp4', 'image/png', 'image/jpeg', 'image/webp'])
  })
  .strict()
export const productionTools = z.record(
  z.string(),
  z
    .object({
      path: z.string(),
      sha256: productionRawSha
    })
    .strict()
)
export const productionBackend = z
  .object({
    id: z.string(),
    capability: z.enum(['shortvideo.run', 'image.generate', 'aivideo.generate']),
    sourceHashes: z.record(z.string(), productionRawSha)
  })
  .strict()
export const productionMediaInfo = z
  .object({
    durationSeconds: z.number().nonnegative(),
    width: z.number().int().nonnegative(),
    height: z.number().int().nonnegative(),
    hasAudio: z.boolean(),
    videoCodec: z.string(),
    subtitleCodec: z.string(),
    bytes: z.number().int().positive()
  })
  .strict()
