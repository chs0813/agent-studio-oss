import { productionRecordPath } from './easel-production-result-fields'
import { z } from 'zod'

const selection = {
  model: z.string().regex(/\S/).max(180).optional(),
  region: z.enum(['cn', 'global']).optional()
}
const check = {
  mode: z.literal('check'),
  provider: z.enum(['minimax', 'agent-gateway']),
  parameters: z.object(selection).strict().optional()
}
const generate = {
  mode: z.literal('generate'),
  provider: z.enum(['minimax', 'agent-gateway']),
  prompt: z.string().max(2000).optional(),
  lyrics: z.string().max(3500).optional(),
  topic: z.string().min(1).max(180).optional(),
  outputPath: z.string().min(1).max(4000).optional(),
  parameters: z
    .object({ ...selection, instrumental: z.boolean(), format: z.enum(['mp3', 'wav']).optional() })
    .strict()
}
export const easelMusicInputSchema = z.discriminatedUnion('mode', [
  z.object(check).strict(),
  z.object(generate).strict()
])
export const easelMusicWriteSchema = z.discriminatedUnion('mode', [
  z.object({ ...check, operation: z.literal('music.run') }).strict(),
  z.object({ ...generate, operation: z.literal('music.run') }).strict()
])

const rawSha = z.string().regex(/^[a-f0-9]{64}$/)
const endpoint = z.url()
const result = {
  kind: z.literal('music'),
  status: z.literal('passed'),
  provider: z.enum(['minimax', 'agent-gateway']),
  backend: z
    .object({
      id: z.string(),
      capability: z.literal('music.run'),
      sourceHashes: z.record(z.string(), rawSha)
    })
    .strict(),
  artifacts: z.array(
    z
      .object({
        path: z.string(),
        sha256: z.string().regex(/^sha256:[a-f0-9]{64}$/),
        bytes: z.number().int().positive(),
        mediaType: z.enum(['audio/mpeg', 'audio/wav'])
      })
      .strict()
  )
}
export const easelMusicResultSchema = z.discriminatedUnion('mode', [
  z
    .object({
      ...result,
      mode: z.literal('check'),
      model: z.string(),
      keyConfigured: z.boolean(),
      accessVerified: z.literal(false),
      endpoint,
      configurationAuthority: z.string()
    })
    .strict(),
  z
    .object({
      ...result,
      mode: z.literal('generate'),
      recordPath: productionRecordPath.optional(),
      providerReceipt: z
        .object({
          endpoint,
          model: z.string(),
          httpStatus: z.number().int(),
          providerStatus: z.number().int().optional(),
          requestedInstrumental: z.boolean(),
          outputTransport: z.enum(['hex', 'bytes']),
          resolvedProvider: z.string().optional(),
          resolvedModel: z.string().optional()
        })
        .strict(),
      implementationSha256: rawSha,
      runtimeTools: z.record(z.string(), z.object({ path: z.string(), sha256: rawSha }).strict()),
      outputInfo: z
        .object({
          durationSeconds: z.number().positive(),
          codec: z.string(),
          sampleRate: z.number().int().positive(),
          channels: z.number().int().positive()
        })
        .strict()
    })
    .strict()
])
