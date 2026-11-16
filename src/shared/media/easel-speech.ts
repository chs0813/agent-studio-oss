import { productionSourceHashes, productionRecordPath } from './easel-production-result-fields'
import { z } from 'zod'

const path = z.string().min(1).max(4000)
const proxy = z
  .string()
  .url()
  .regex(/^https?:\/\//)
  .optional()
const speak = {
  mode: z.literal('speak'),
  text: z
    .string()
    .min(1)
    .max(1024 * 1024)
    .optional(),
  textPath: path.optional(),
  topic: z.string().min(1).max(180).optional(),
  outputPath: path.optional(),
  subtitlePath: path.optional(),
  parameters: z
    .object({
      engine: z.enum(['auto', 'closed', 'edge']).optional(),
      voice: z.string().min(1).max(400).optional(),
      rate: z
        .string()
        .regex(/^[+-]\d+%$/)
        .optional(),
      volume: z
        .string()
        .regex(/^[+-]\d+%$/)
        .optional(),
      pitch: z
        .string()
        .regex(/^[+-]\d+Hz$/)
        .optional(),
      format: z.enum(['auto', 'mp3', 'wav', 'm4a']).optional(),
      proxy
    })
    .strict()
    .optional()
}
const voices = {
  mode: z.literal('voices'),
  parameters: z.object({ all: z.boolean().optional(), proxy }).strict().optional()
}
const selftest = { mode: z.literal('selftest') }
export const easelSpeechInputSchema = z.discriminatedUnion('mode', [
  z.object(speak).strict(),
  z.object(voices).strict(),
  z.object(selftest).strict()
])
export const easelSpeechWriteSchema = z.discriminatedUnion('mode', [
  z.object({ operation: z.literal('tts.run'), ...speak }).strict(),
  z.object({ operation: z.literal('tts.run'), ...voices }).strict(),
  z.object({ operation: z.literal('tts.run'), ...selftest }).strict()
])
const rawSha = z.string().regex(/^[a-f0-9]{64}$/)
// Source names come from registered adapters, not workspace executable imports.
export const easelSpeechSourceHashesSchema = productionSourceHashes
export const easelSpeechResultSchema = z
  .object({
    kind: z.literal('speech'),
    recordPath: productionRecordPath.optional(),
    voiceCalls: z.array(z.record(z.string(), z.unknown())).optional(),
    mode: z.enum(['speak', 'voices', 'selftest']),
    status: z.literal('passed'),
    runtimeTools: z.record(
      z.string(),
      z.object({ path: z.string(), sha256: rawSha, version: z.string() }).strict()
    ),
    executedCommands: z.array(z.array(z.string())),
    artifacts: z.array(
      z
        .object({
          path: z.string(),
          sha256: z.string().regex(/^sha256:[a-f0-9]{64}$/),
          bytes: z.number().int().nonnegative(),
          mediaType: z.enum(['audio/mpeg', 'audio/wav', 'audio/mp4', 'application/x-subrip'])
        })
        .strict()
    ),
    outputInfo: z
      .object({
        path: z.string(),
        size_bytes: z.number().int().positive(),
        duration_sec: z.number().positive(),
        codec: z.string(),
        sample_rate: z.number().int().positive(),
        channels: z.number().int().positive()
      })
      .strict()
      .optional(),
    inputInfo: z.object({ path: z.string(), sha256: rawSha }).strict().optional(),
    originalReport: z.string(),
    diagnostics: z.string(),
    backend: z
      .object({
        id: z.string(),
        capability: z.literal('tts.run'),
        sourceHashes: z.record(z.string(), rawSha)
      })
      .strict()
  })
  .strict()
