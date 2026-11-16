import { z } from 'zod'
const path = z.string().min(1).max(4096)
const chapter = z
  .object({
    start: z.number().nonnegative(),
    title: z
      .string()
      .min(6)
      .max(16)
      .regex(/^[^\r\n]+$/)
  })
  .strict()
export const easelChaptersInputSchema = z
  .object({
    inputPath: path,
    transcriptPath: path,
    chapters: z.array(chapter).min(1),
    platform: z.enum(['youtube', 'bilibili', 'general']).optional(),
    topic: z.string().min(1).max(160).optional()
  })
  .strict()
export const easelChaptersWriteSchema = easelChaptersInputSchema.extend({
  operation: z.literal('chapters.write')
})
const sha = z.string().regex(/^[a-f0-9]{64}$/)
export const easelChaptersResultSchema = z
  .object({
    kind: z.literal('chapters'),
    status: z.literal('passed'),
    sourceAuthority: z.literal('skills/video-chapters/SKILL.md'),
    boundaryAuthority: z.literal('role_agent'),
    platform: z.enum(['youtube', 'bilibili', 'general']),
    durationSec: z.number().positive(),
    chapters: z.array(chapter),
    transcriptSegments: z.number().int().positive(),
    runtimeTools: z.record(z.string(), z.object({ path: z.string(), sha256: sha }).strict()),
    executedCommands: z.array(z.array(z.string())),
    sources: z.array(z.object({ path: z.string(), sha256: sha }).strict()),
    diagnostics: z.string(),
    backend: z
      .object({
        id: z.string(),
        capability: z.literal('chapters.write'),
        sourceHashes: z.record(z.string(), sha)
      })
      .strict(),
    artifacts: z.array(
      z
        .object({
          path: z.string(),
          sha256: z.string().regex(/^sha256:[a-f0-9]{64}$/),
          bytes: z.number().int().positive(),
          mediaType: z.enum(['text/plain', 'application/json'])
        })
        .strict()
    )
  })
  .strict()
