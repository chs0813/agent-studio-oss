import { z } from 'zod'
import {
  productionArtifact,
  productionBackend,
  productionMediaInfo,
  productionRawSha,
  productionTools
} from './easel-production-result-fields'

const text = z.string().regex(/\S/)
const identity = {
  provider: text.max(80).optional(),
  model: text.max(180).optional()
}
const common = {
  ...identity,
  prompt: text.max(2000),
  topic: text.max(160).optional(),
  outputPath: text.max(4096).optional(),
  parameters: z
    .object({
      ratio: z.enum(['16:9', '9:16', '1:1']),
      duration: z.number().int().min(4).max(30).optional(),
      audio: z.enum(['auto', 'on', 'off']).optional(),
      timeout: z.number().int().min(1).max(900).optional(),
      pollInterval: z.number().int().min(1).max(60).optional()
    })
    .strict()
}
const inputs = [
  z.object({ mode: z.literal('check'), ...identity }).strict(),
  z.object({ mode: z.literal('text2video'), ...common }).strict(),
  z.object({ mode: z.literal('image2video'), ...common, imagePath: text.max(4096) }).strict()
] as const
export const easelAiVideoInputSchema = z.discriminatedUnion('mode', inputs)
export const easelAiVideoWriteSchema = z.discriminatedUnion('mode', [
  inputs[0].extend({ operation: z.literal('aivideo.generate') }).strict(),
  inputs[1].extend({ operation: z.literal('aivideo.generate') }).strict(),
  inputs[2].extend({ operation: z.literal('aivideo.generate') }).strict()
])
export const easelAiVideoResultSchema = z
  .object({
    recordPath: z
      .string()
      .regex(/^outputs\/production-records\/[a-f0-9]{32}\.json$/)
      .optional(),
    kind: z.literal('video_generation'),
    mode: z.enum(['check', 'text2video', 'image2video']),
    status: z.literal('passed'),
    sourceAuthority: z.string(),
    authoritySha256: productionRawSha,
    backend: productionBackend,
    provider: z
      .object({
        id: z.string(),
        model: z.string(),
        configured: z.boolean(),
        host: z.string(),
        missing: z.array(z.string()),
        nativeAudioDeclared: z.boolean(),
        dialogueFaithfulDeclared: z.boolean()
      })
      .strict(),
    accessVerified: z.boolean(),
    inputHashes: z.record(z.string(), productionRawSha),
    runtimeTools: productionTools,
    parameters: common.parameters.optional(),
    outputInfo: productionMediaInfo.optional(),
    note: z.string().optional(),
    artifacts: z.array(productionArtifact)
  })
  .strict()
