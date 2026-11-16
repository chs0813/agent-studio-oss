import { z } from 'zod'

const path = z.string().min(1).max(4096)
const color = z
  .string()
  .regex(
    /^(?:0x[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?|#[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?|[A-Za-z][A-Za-z0-9]*)(?:@(?:0(?:\.\d+)?|1(?:\.0+)?))?$/
  )
const size = z
  .string()
  .regex(/^\d+x\d+$/)
  .refine((value) =>
    value.split('x').every((entry) => Number(entry) > 0 && Number(entry) % 2 === 0)
  )
const destination = { outputPath: path.optional(), topic: z.string().min(1).max(160).optional() }
const transitions = z.enum([
  'none',
  'fade',
  'fadeblack',
  'fadewhite',
  'wipeleft',
  'slideup',
  'circleopen'
])
const text = z.string().refine((value) => !value.includes('\0'))
const background = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('color'), color }).strict(),
  z.object({ kind: z.literal('gradient'), color, color2: color }).strict(),
  z.object({ kind: z.literal('image'), path }).strict()
])
const inputs = [
  z
    .object({
      mode: z.literal('card'),
      ...destination,
      title: text.optional(),
      subtitle: text.optional(),
      cta: text.optional(),
      logoPath: path.optional(),
      fontPath: path.optional(),
      background: background.optional(),
      parameters: z
        .object({
          size: size.optional(),
          duration: z.number().positive().optional(),
          preset: z.enum(['intro', 'outro']).optional(),
          logoWidth: z.number().int().positive().optional(),
          titleSize: z.number().int().positive().optional(),
          titleColor: color.optional(),
          subtitleColor: color.optional(),
          ctaColor: color.optional()
        })
        .strict()
        .optional()
    })
    .strict(),
  z
    .object({
      mode: z.literal('attach'),
      ...destination,
      mainPath: path,
      introPath: path.optional(),
      outroPath: path.optional(),
      parameters: z
        .object({
          size: size.optional(),
          transition: transitions.optional(),
          transDuration: z.number().positive().optional()
        })
        .strict()
        .optional()
    })
    .strict(),
  z.object({ mode: z.literal('selftest') }).strict()
] as const
export const easelIntroOutroInputSchema = z.discriminatedUnion('mode', inputs)
export const easelIntroOutroWriteSchema = z.discriminatedUnion('mode', [
  inputs[0].extend({ operation: z.literal('introoutro.run') }),
  inputs[1].extend({ operation: z.literal('introoutro.run') }),
  inputs[2].extend({ operation: z.literal('introoutro.run') })
])
const sha = z.string().regex(/^[a-f0-9]{64}$/)
const info = z
  .object({
    durationSeconds: z.number().nonnegative(),
    width: z.number().int().nonnegative(),
    height: z.number().int().nonnegative(),
    hasAudio: z.boolean(),
    bytes: z.number().int().positive()
  })
  .strict()
export const easelIntroOutroResultSchema = z
  .object({
    kind: z.literal('introoutro'),
    mode: z.enum(['card', 'attach', 'selftest']),
    status: z.literal('passed'),
    sourceAuthority: z.string().min(1),
    runtimeTools: z.record(z.string(), z.object({ path: z.string(), sha256: sha }).strict()),
    executedCommands: z.array(z.array(z.string())),
    originalReport: z.string(),
    diagnostics: z.string(),
    inputInfo: z.record(z.string(), info).optional(),
    outputInfo: info.optional(),
    effectiveTransDuration: z.number().positive().optional(),
    normalizedSegmentDurations: z.array(z.number().positive()).optional(),
    sources: z.array(z.object({ path: z.string(), sha256: sha }).strict()).optional(),
    parameters: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
    fontInfo: z.object({ path: z.string(), sha256: sha }).strict().optional(),
    backend: z
      .object({
        id: z.string(),
        capability: z.literal('introoutro.run'),
        sourceHashes: z.record(z.string(), sha)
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
