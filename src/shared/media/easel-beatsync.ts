import { z } from 'zod'

const path = z.string().min(1).max(4096)
const size = z
  .string()
  .regex(/^[1-9]\d*x[1-9]\d*$/)
  .refine((value) =>
    value.split('x').every((n) => Number.isSafeInteger(Number(n)) && Number(n) % 2 === 0)
  )
const fallbackInterval = z.number().positive().optional()
const inputs = [
  z
    .object({
      mode: z.literal('beats'),
      musicPath: path,
      parameters: z.object({ fallbackInterval }).strict().optional()
    })
    .strict(),
  z
    .object({
      mode: z.literal('build'),
      musicPath: path,
      inputPaths: z.array(path).min(1).optional(),
      imagesDir: path.optional(),
      outputPath: path.optional(),
      topic: z.string().min(1).max(160).optional(),
      parameters: z
        .object({
          size,
          every: z.number().int().positive().optional(),
          effect: z.enum(['none', 'zoom', 'flash']).optional(),
          maxDuration: z.number().positive().optional(),
          fallbackInterval
        })
        .strict()
    })
    .strict(),
  z.object({ mode: z.literal('selftest') }).strict()
] as const
export const easelBeatSyncInputSchema = z.discriminatedUnion('mode', inputs)
export const easelBeatSyncWriteSchema = z.discriminatedUnion('mode', [
  inputs[0].extend({ operation: z.literal('beatsync.run') }),
  inputs[1].extend({ operation: z.literal('beatsync.run') }),
  inputs[2].extend({ operation: z.literal('beatsync.run') })
])

const rawSha = z.string().regex(/^[a-f0-9]{64}$/)
export const easelBeatSyncResultSchema = z
  .object({
    kind: z.literal('beat_sync'),
    mode: z.enum(['beats', 'build', 'selftest']),
    status: z.literal('passed'),
    sourceAuthority: z.string().min(1),
    runtimeTools: z.record(z.string(), z.object({ path: z.string(), sha256: rawSha }).strict()),
    executedCommands: z.array(z.array(z.string())),
    originalReport: z.string(),
    diagnostics: z.string(),
    beats: z.array(z.number().nonnegative()).optional(),
    tempo: z.number().nonnegative().optional(),
    usedFallback: z.boolean().optional(),
    inputInfo: z
      .object({
        musicPath: z.string(),
        durationSeconds: z.number().positive(),
        sources: z.array(z.object({ path: z.string(), sha256: rawSha }).strict())
      })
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
    segments: z
      .array(
        z
          .object({
            source: z.string(),
            start: z.number().nonnegative(),
            end: z.number().positive()
          })
          .strict()
      )
      .optional(),
    every: z.number().int().positive().optional(),
    effect: z.enum(['none', 'zoom', 'flash']).optional(),
    size: size.optional(),
    backend: z
      .object({
        id: z.string(),
        capability: z.literal('beatsync.run'),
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
