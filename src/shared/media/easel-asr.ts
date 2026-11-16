import { z } from 'zod'
const path = z.string().min(1).max(4096)
const format = z.enum(['srt', 'ass', 'txt', 'json'])
const parameters = z
  .object({
    language: z.string().regex(/^(auto|[a-z]{2,3})$/),
    model: z.string().regex(/^[a-z][a-z0-9.-]*$/),
    device: z.enum(['cpu', 'cuda', 'auto']),
    computeType: z.enum([
      'default',
      'auto',
      'int8',
      'int8_float32',
      'int8_float16',
      'int8_bfloat16',
      'int16',
      'float16',
      'bfloat16',
      'float32'
    ]),
    maxLineChars: z.number().int().positive(),
    beamSize: z.number().int().positive(),
    wordTimestamps: z
      .boolean()
      .optional()
      .describe('Actual model word timings, requiring explicit JSON output'),
    resolution: z
      .string()
      .regex(/^[1-9][0-9]*[xX][1-9][0-9]*$/)
      .optional()
  })
  .strict()
const inputs = [
  parameters
    .partial()
    .extend({
      mode: z.literal('transcribe'),
      inputPath: path,
      format: format.optional(),
      outputPath: path.optional(),
      topic: z.string().min(1).max(160).optional()
    })
    .strict(),
  z.object({ mode: z.literal('info') }).strict(),
  z.object({ mode: z.literal('selftest') }).strict(),
  z
    .object({
      mode: z.literal('burn'),
      inputPath: path,
      subtitlePath: path,
      outputPath: path.optional()
    })
    .strict()
] as const
const wordFormat = (value: { mode: string; format?: string; wordTimestamps?: boolean }) =>
  value.mode !== 'transcribe' || !value.wordTimestamps || value.format === 'json'
export const easelAsrInputSchema = z.discriminatedUnion('mode', inputs).refine(wordFormat, {
  error: 'Actual word timestamps require explicit JSON output'
})
export const easelAsrWriteSchema = z
  .discriminatedUnion('mode', [
    inputs[0].extend({ operation: z.literal('asr.run') }),
    inputs[1].extend({ operation: z.literal('asr.run') }),
    inputs[2].extend({ operation: z.literal('asr.run') }),
    inputs[3].extend({ operation: z.literal('asr.run') })
  ])
  .refine(wordFormat, { error: 'Actual word timestamps require explicit JSON output' })
const sha = z.string().regex(/^[a-f0-9]{64}$/)
export const easelAsrResultSchema = z
  .object({
    kind: z.literal('asr'),
    mode: z.enum(['transcribe', 'info', 'selftest', 'burn']),
    status: z.enum(['passed', 'no_speech']),
    sourceAuthority: z.string(),
    runtimeTools: z.record(z.string(), z.object({ path: z.string(), sha256: sha }).strict()),
    executedCommands: z.array(z.array(z.string())),
    originalReport: z.string(),
    diagnostics: z.string(),
    format: format.optional(),
    speechDetected: z.boolean().optional(),
    wordCount: z.number().int().nonnegative().optional(),
    parameters: parameters.optional(),
    inputInfo: z
      .object({
        width: z.number().int().positive(),
        height: z.number().int().positive(),
        durationSeconds: z.number().positive(),
        hasAudio: z.boolean()
      })
      .strict()
      .optional(),
    outputInfo: z
      .object({
        width: z.number().int().positive(),
        height: z.number().int().positive(),
        durationSeconds: z.number().positive(),
        hasAudio: z.boolean()
      })
      .strict()
      .optional(),
    sources: z.array(z.object({ path: z.string(), sha256: sha }).strict()).optional(),
    cues: z
      .array(
        z
          .object({
            start: z.number().nonnegative(),
            end: z.number().nonnegative(),
            text: z.string()
          })
          .strict()
      )
      .optional(),
    transcription: z
      .object({
        source: z.string(),
        model: z.string(),
        language: z.string().nullable(),
        duration_sec: z.number().nullable(),
        num_segments: z.number().int().nonnegative()
      })
      .strict()
      .optional(),
    runtimeModel: z
      .object({
        requestedModel: z.string(),
        path: z.string(),
        localFilesOnly: z.literal(true),
        files: z.record(
          z.string(),
          z.object({ sha256: sha, bytes: z.number().int().positive() }).strict()
        ),
        libraryVersions: z.record(z.string(), z.string())
      })
      .strict()
      .optional(),
    originalModels: z.array(z.string()).optional(),
    modelAvailability: z
      .record(z.string(), z.object({ ready: z.boolean(), path: z.string().optional() }).strict())
      .optional(),
    backend: z
      .object({
        id: z.string(),
        capability: z.literal('asr.run'),
        sourceHashes: z.record(z.string(), sha)
      })
      .strict(),
    artifacts: z.array(
      z
        .object({
          path: z.string(),
          sha256: z.string().regex(/^sha256:[a-f0-9]{64}$/),
          bytes: z.number().int().positive(),
          mediaType: z.enum([
            'application/x-subrip',
            'text/x-ssa',
            'text/plain',
            'application/json',
            'video/mp4'
          ])
        })
        .strict()
    )
  })
  .strict()
