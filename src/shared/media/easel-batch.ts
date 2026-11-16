import { z } from 'zod'
import { productionRawSha, productionTools } from './easel-production-result-fields'

const directory = z
  .string()
  .min(1)
  .max(4096)
  .refine(
    (value) =>
      !value.startsWith('/') &&
      !value.includes('\\') &&
      !value.includes(':') &&
      !value.split('/').includes('..'),
    'Use a relative workspace directory'
  )
const common = {
  mode: z.enum(['preview', 'run']),
  inputDirectory: directory,
  outputDirectory: directory.refine((value) => value.startsWith('outputs/')).optional(),
  outputExtension: z
    .string()
    .regex(/^\.[a-z0-9]+$/)
    .optional()
}
const inputs = [
  z
    .object({
      ...common,
      media: z.literal('image'),
      action: z.literal('resize'),
      parameters: z
        .object({
          width: z.number().int().positive().optional(),
          height: z.number().int().positive().optional(),
          percent: z.number().positive().optional(),
          keepRatio: z.boolean().optional(),
          quality: z.number().int().min(1).max(100).optional()
        })
        .strict()
        .optional()
    })
    .strict(),
  z
    .object({
      ...common,
      media: z.literal('video'),
      action: z.literal('aspect'),
      parameters: z
        .object({
          ratio: z.enum(['16:9', '9:16', '1:1', '4:3', '3:4']),
          mode: z.enum(['pad', 'crop']).optional(),
          padcolor: z
            .string()
            .regex(/^[A-Za-z0-9_#]+$/)
            .optional()
        })
        .strict()
    })
    .strict(),
  z
    .object({
      ...common,
      media: z.literal('audio'),
      action: z.literal('normalize'),
      parameters: z
        .object({
          i: z.number().min(-70).max(-5).optional(),
          tp: z.number().min(-9).max(0).optional(),
          lra: z.number().min(1).max(50).optional(),
          bitrate: z
            .string()
            .regex(/^\d+k$/)
            .optional()
        })
        .strict()
        .optional()
    })
    .strict()
] as const
const outputRequired = (value: { mode: string; outputDirectory?: string }) =>
  value.mode === 'preview' || Boolean(value.outputDirectory)
export const easelBatchInputSchema = z
  .discriminatedUnion('media', inputs)
  .refine(outputRequired, 'Choose an output directory before running')
export const easelBatchWriteSchema = z
  .discriminatedUnion('media', [
    inputs[0].extend({ operation: z.literal('batch.run') }).strict(),
    inputs[1].extend({ operation: z.literal('batch.run') }).strict(),
    inputs[2].extend({ operation: z.literal('batch.run') }).strict()
  ])
  .refine(outputRequired, 'Choose an output directory before running')

const artifact = z
  .object({
    path: z.string().regex(/^outputs\//),
    sha256: z.string().regex(/^sha256:[a-f0-9]{64}$/),
    bytes: z.number().int().positive(),
    mediaType: z.string().regex(/^(image|video|audio)\/[a-z0-9.+-]+$/)
  })
  .strict()
export const easelBatchResultSchema = z
  .object({
    kind: z.literal('batch'),
    mode: z.enum(['preview', 'run']),
    media: z.enum(['image', 'video', 'audio']),
    action: z.enum(['resize', 'aspect', 'normalize']),
    status: z.enum(['passed', 'partial', 'rejected']),
    inputs: z.array(z.string()).max(50),
    succeeded: z.number().int().nonnegative(),
    failed: z.number().int().nonnegative(),
    failures: z.array(z.object({ inputPath: z.string(), error: z.string().max(400) }).strict()),
    members: z.array(
      z
        .object({
          inputPath: z.string(),
          status: z.literal('passed'),
          owner: z
            .object({
              implementationSha256: productionRawSha.optional(),
              runtimeTools: productionTools.optional(),
              backendId: z.string().optional()
            })
            .strict(),
          artifacts: z.array(artifact)
        })
        .strict()
    ),
    artifacts: z.array(artifact),
    originalSha256: productionRawSha,
    implementationSha256: productionRawSha,
    backend: z
      .object({
        id: z.string(),
        capability: z.literal('batch.run'),
        sourceHashes: z.record(z.string(), productionRawSha)
      })
      .strict()
      .optional(),
    recordPath: z
      .string()
      .regex(/^outputs\/production-records\/[a-f0-9]{32}\.json$/)
      .optional()
  })
  .strict()
