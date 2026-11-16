import { z } from 'zod'

const path = z.string().min(1).max(4096)
const ratio = z.enum(['9:16', '16:9', '1:1', '4:5', '3:4', '4:3', '21:9'])
const strategy = z.enum(['blur', 'crop', 'smart'])
const parameters = z
  .object({
    size: z
      .string()
      .regex(/^[1-9][0-9]*[xX][1-9][0-9]*$/)
      .optional(),
    focusX: z.number().min(0).max(1).optional(),
    focusY: z.number().min(0).max(1).optional(),
    blurSigma: z.number().int().min(0).max(1024).optional()
  })
  .strict()
const inputs = [
  z
    .object({
      mode: z.literal('reframe'),
      inputPath: path,
      ratio,
      strategy: strategy.optional(),
      parameters: parameters.optional(),
      outputPath: path.optional(),
      topic: z.string().min(1).max(160).optional()
    })
    .strict(),
  z.object({ mode: z.literal('selftest') }).strict()
] as const
export const easelReframeInputSchema = z.discriminatedUnion('mode', inputs)
export const easelReframeWriteSchema = z.discriminatedUnion('mode', [
  inputs[0].extend({ operation: z.literal('reframe.run') }),
  inputs[1].extend({ operation: z.literal('reframe.run') })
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
export const easelReframeMediaInfoSchema = info
export const easelReframeResultSchema = z
  .object({
    kind: z.literal('reframe'),
    mode: z.enum(['reframe', 'selftest']),
    status: z.literal('passed'),
    sourceAuthority: z.string().min(1),
    runtimeTools: z.record(z.string(), z.object({ path: z.string(), sha256: rawSha }).strict()),
    executedCommands: z.array(z.array(z.string())),
    originalReport: z.string(),
    diagnostics: z.string(),
    ratio: ratio.optional(),
    strategy: strategy.optional(),
    parameters: parameters.optional(),
    inputInfo: info.optional(),
    outputInfo: info.optional(),
    sources: z.array(z.object({ path: z.string(), sha256: rawSha }).strict()).optional(),
    effectiveFocus: z
      .object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) })
      .strict()
      .optional(),
    faceDetection: z
      .object({
        samples: z.number().int().positive(),
        focusX: z.number().min(0).max(1).nullable(),
        status: z.enum(['detected', 'no_face', 'unavailable', 'unreadable']),
        opencvVersion: z.string().optional(),
        modelPath: z.string().optional(),
        modelSha256: rawSha.optional()
      })
      .strict()
      .optional(),
    backend: z
      .object({
        id: z.string(),
        capability: z.literal('reframe.run'),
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
