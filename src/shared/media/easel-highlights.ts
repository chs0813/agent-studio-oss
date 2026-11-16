import { z } from 'zod'
const path = z.string().min(1).max(4096)
const segment = z
  .object({
    start: z.number(),
    end: z.number(),
    label: z.string().optional(),
    score: z.number().optional()
  })
  .strict()
const ratio = z.enum(['9:16', '16:9', '1:1', '4:5', '3:4', '4:3', '21:9'])
const common = { inputPath: path, topic: z.string().min(1).max(160).optional() }
const inputs = [
  z
    .object({
      mode: z.literal('energy'),
      ...common,
      top: z.number().int().positive().optional(),
      clipLength: z.number().positive().optional(),
      minGap: z.number().nonnegative().optional(),
      outputPath: path.optional()
    })
    .strict(),
  z
    .object({
      mode: z.literal('cut'),
      ...common,
      segments: z.array(segment).min(1).optional(),
      segmentsPath: path.optional(),
      pad: z.number().nonnegative().optional(),
      reframeRatio: ratio.optional(),
      reframeMode: z.enum(['blur', 'crop', 'smart']).optional(),
      outputDir: path.optional()
    })
    .strict()
    .refine((value) => Boolean(value.segments) !== Boolean(value.segmentsPath), {
      message: 'Cut requires exactly one segment source'
    }),
  z.object({ mode: z.literal('selftest') }).strict()
] as const
export const easelHighlightsInputSchema = z.discriminatedUnion('mode', inputs)
export const easelHighlightsWriteSchema = z.discriminatedUnion('mode', [
  inputs[0].extend({ operation: z.literal('highlights.run') }),
  inputs[1].safeExtend({ operation: z.literal('highlights.run') }),
  inputs[2].extend({ operation: z.literal('highlights.run') })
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
const face = z
  .object({
    samples: z.number().int().positive(),
    focusX: z.number().min(0).max(1).nullable(),
    status: z.enum(['detected', 'no_face', 'unavailable', 'unreadable']),
    opencvVersion: z.string().optional(),
    modelPath: z.string().optional(),
    modelSha256: rawSha.optional()
  })
  .strict()
export const easelHighlightsResultSchema = z
  .object({
    kind: z.literal('highlights'),
    mode: z.enum(['energy', 'cut', 'selftest']),
    status: z.literal('passed'),
    sourceAuthority: z.string().min(1),
    runtimeTools: z.record(z.string(), z.object({ path: z.string(), sha256: rawSha }).strict()),
    executedCommands: z.array(z.array(z.string())),
    originalReport: z.string(),
    diagnostics: z.string(),
    inputInfo: info.optional(),
    sources: z.array(z.object({ path: z.string(), sha256: rawSha }).strict()).optional(),
    candidates: z.array(segment).optional(),
    clips: z
      .array(
        z
          .object({
            file: z.string(),
            start: z.number(),
            end: z.number(),
            duration: z.number(),
            label: z.string()
          })
          .strict()
      )
      .optional(),
    outputInfo: z.array(info.extend({ file: z.string() })).optional(),
    pad: z.number().nonnegative().optional(),
    reframes: z.array(
      z
        .object({
          ratio,
          strategy: z.enum(['blur', 'crop', 'smart']),
          faceDetection: face.optional()
        })
        .strict()
    ),
    backend: z
      .object({
        id: z.string(),
        capability: z.literal('highlights.run'),
        sourceHashes: z.record(z.string(), rawSha)
      })
      .strict(),
    artifacts: z.array(
      z
        .object({
          path: z.string(),
          sha256: z.string().regex(/^sha256:[a-f0-9]{64}$/),
          bytes: z.number().int().positive(),
          mediaType: z.enum(['video/mp4', 'application/json'])
        })
        .strict()
    )
  })
  .strict()
