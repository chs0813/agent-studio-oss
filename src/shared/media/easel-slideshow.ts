import { z } from 'zod'

const path = z.string().min(1).max(4096)
const size = z
  .string()
  .regex(/^[1-9]\d*x[1-9]\d*$/)
  .refine((v) => v.split('x').every((n) => Number.isSafeInteger(Number(n)) && Number(n) % 2 === 0))
const transition = z.enum([
  'none',
  'fade',
  'fadeblack',
  'fadewhite',
  'wipeleft',
  'wiperight',
  'slideup',
  'slidedown',
  'circleopen',
  'dissolve'
])
const inputs = [
  z
    .object({
      mode: z.literal('build'),
      inputPaths: z.array(path).min(1).optional(),
      imagesDir: path.optional(),
      bgmPath: path.optional(),
      captionsFile: path.optional(),
      fontPath: path.optional(),
      outputPath: path.optional(),
      topic: z.string().min(1).max(160).optional(),
      parameters: z
        .object({
          size,
          per: z.number().positive().optional(),
          transition: transition.optional(),
          transDuration: z.number().positive().optional(),
          bgmVolume: z.number().nonnegative().optional(),
          captions: z.string().optional(),
          noKenburns: z.boolean().optional(),
          fit: z.enum(['pad', 'crop']).optional()
        })
        .strict()
    })
    .strict(),
  z.object({ mode: z.literal('selftest') }).strict()
] as const
export const easelSlideshowInputSchema = z.discriminatedUnion('mode', inputs)
export const easelSlideshowWriteSchema = z.discriminatedUnion('mode', [
  inputs[0].extend({ operation: z.literal('slideshow.run') }),
  inputs[1].extend({ operation: z.literal('slideshow.run') })
])
const rawSha = z.string().regex(/^[a-f0-9]{64}$/)
export const easelSlideshowResultSchema = z
  .object({
    kind: z.literal('slideshow'),
    mode: z.enum(['build', 'selftest']),
    status: z.literal('passed'),
    sourceAuthority: z.string().min(1),
    fontInfo: z.object({ path: z.string(), sha256: rawSha }).strict().optional(),
    runtimeTools: z.record(z.string(), z.object({ path: z.string(), sha256: rawSha }).strict()),
    executedCommands: z.array(z.array(z.string())),
    originalReport: z.string(),
    diagnostics: z.string(),
    inputInfo: z
      .object({ sources: z.array(z.object({ path: z.string(), sha256: rawSha }).strict()) })
      .strict()
      .optional(),
    outputInfo: z
      .object({
        durationSeconds: z.number().positive(),
        width: z.number().int().nonnegative(),
        height: z.number().int().nonnegative(),
        hasAudio: z.boolean(),
        bytes: z.number().int().positive()
      })
      .strict()
      .optional(),
    imageCount: z.number().int().positive().optional(),
    size: size.optional(),
    per: z.number().positive().optional(),
    transition: transition.optional(),
    transDuration: z.number().nonnegative().optional(),
    hasBgm: z.boolean().optional(),
    kenburns: z.boolean().optional(),
    backend: z
      .object({
        id: z.string(),
        capability: z.literal('slideshow.run'),
        sourceHashes: z.record(z.string(), rawSha)
      })
      .strict(),
    artifacts: z.array(
      z
        .object({
          path: z.string(),
          sha256: z.string().regex(/^sha256:[a-f0-9]{64}$/),
          bytes: z.number().int().positive(),
          mediaType: z.literal('video/mp4')
        })
        .strict()
    )
  })
  .strict()
