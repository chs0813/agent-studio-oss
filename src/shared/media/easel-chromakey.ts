import { z } from 'zod'

const path = z.string().min(1).max(4096)
const color = z
  .string()
  .regex(
    /^(?:0x[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?|#[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?|[A-Za-z][A-Za-z0-9]*)$/
  )
const background = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('image'), path }).strict(),
  z.object({ kind: z.literal('video'), path }).strict(),
  z.object({ kind: z.literal('color'), color }).strict(),
  z.object({ kind: z.literal('blur') }).strict()
])
const inputs = [
  z
    .object({
      mode: z.literal('key'),
      inputPath: path,
      background,
      outputPath: path.optional(),
      topic: z.string().min(1).max(160).optional(),
      parameters: z
        .object({
          color: color.optional(),
          similarity: z.number().min(0.00001).max(1).optional(),
          blend: z.number().min(0).max(1).optional(),
          blurSigma: z.number().int().min(0).max(1024).optional()
        })
        .strict()
        .optional()
    })
    .strict(),
  z.object({ mode: z.literal('selftest') }).strict()
] as const
export const easelChromaKeyInputSchema = z.discriminatedUnion('mode', inputs)
export const easelChromaKeyWriteSchema = z.discriminatedUnion('mode', [
  inputs[0].extend({ operation: z.literal('chromakey.run') }),
  inputs[1].extend({ operation: z.literal('chromakey.run') })
])
const rawSha = z.string().regex(/^[a-f0-9]{64}$/)
const info = z
  .object({
    durationSeconds: z.number().nonnegative(),
    width: z.number().int().nonnegative(),
    height: z.number().int().nonnegative(),
    hasAudio: z.boolean(),
    bytes: z.number().int().positive()
  })
  .strict()
export const easelChromaKeyResultSchema = z
  .object({
    kind: z.literal('chromakey'),
    mode: z.enum(['key', 'selftest']),
    status: z.literal('passed'),
    sourceAuthority: z.string().min(1),
    despillType: z.enum(['green', 'blue', 'none']).optional(),
    backgroundFrameClock: z.string().min(1).optional(),
    runtimeTools: z.record(z.string(), z.object({ path: z.string(), sha256: rawSha }).strict()),
    executedCommands: z.array(z.array(z.string())),
    originalReport: z.string(),
    diagnostics: z.string(),
    inputInfo: z
      .object({
        foreground: info,
        sources: z.array(z.object({ path: z.string(), sha256: rawSha }).strict())
      })
      .strict()
      .optional(),
    outputInfo: info.optional(),
    background: background.optional(),
    keyColor: color.optional(),
    similarity: z.number().min(0.00001).max(1).optional(),
    blend: z.number().min(0).max(1).optional(),
    blurSigma: z.number().int().min(0).max(1024).optional(),
    backend: z
      .object({
        id: z.string(),
        capability: z.literal('chromakey.run'),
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
