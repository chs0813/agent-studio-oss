import { z } from 'zod'
import {
  productionArtifact,
  productionRawSha,
  productionRecordPath
} from './easel-production-result-fields'

const path = z.string().min(1).max(4096)
const model = z.enum(['u2net', 'u2netp', 'u2net_human_seg', 'isnet-general-use', 'silueta'])
const background = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('transparent') }).strict(),
  z.object({ kind: z.literal('color'), color: z.string().min(1).max(128) }).strict(),
  z.object({ kind: z.literal('image'), imagePath: path }).strict()
])
const inputs = [
  z.object({ mode: z.literal('check'), model: model.optional() }).strict(),
  z
    .object({
      mode: z.literal('remove'),
      inputPath: path,
      outputPath: path.regex(/^outputs[\\/].+\.(png|jpe?g|webp)$/i),
      model: model.optional(),
      alphaMatting: z.boolean().optional(),
      background: background.optional(),
      topic: z.string().min(1).max(160).optional()
    })
    .strict()
] as const
export const easelRemoveBackgroundInputSchema = z.discriminatedUnion('mode', inputs)
export const easelRemoveBackgroundWriteSchema = z.discriminatedUnion('mode', [
  inputs[0].extend({ operation: z.literal('image.remove-bg') }),
  inputs[1].extend({ operation: z.literal('image.remove-bg') })
])
export const easelRemoveBackgroundResultSchema = z
  .object({
    recordPath: productionRecordPath.optional(),
    kind: z.literal('background_removal'),
    mode: z.enum(['check', 'remove']),
    status: z.literal('passed'),
    sourceAuthority: z.literal('shared/scripts/remove_bg.py'),
    model,
    runtimeReady: z.boolean(),
    modelCache: z
      .object({
        cached: z.boolean(),
        path: z.string().nullable(),
        sha256: productionRawSha.nullable()
      })
      .strict(),
    originalReport: z.string(),
    diagnostics: z.string(),
    inputHashes: z.record(z.string(), productionRawSha),
    outputInfo: z
      .object({
        width: z.number().int().positive(),
        height: z.number().int().positive(),
        format: z.string(),
        alphaExtrema: z.tuple([z.number().int().min(0).max(255), z.number().int().min(0).max(255)]),
        backgroundMode: z.enum(['transparent', 'color', 'image', 'automatic-white'])
      })
      .strict()
      .optional(),
    artifacts: z.array(productionArtifact),
    backend: z
      .object({
        id: z.string(),
        capability: z.literal('image.remove-bg'),
        sourceHashes: z.record(z.string(), productionRawSha)
      })
      .strict()
  })
  .strict()
