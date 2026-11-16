import { z } from 'zod'
import {
  productionArtifact,
  productionBackend,
  productionRawSha,
  productionTools
} from './easel-production-result-fields'

const imageInfo = z
  .object({
    path: z.string(),
    format: z.enum(['png', 'jpeg', 'webp']),
    bytes: z.number().int().positive(),
    dimensionsVerified: z.boolean(),
    width: z.number().int().positive().optional(),
    height: z.number().int().positive().optional(),
    codec: z.string().optional()
  })
  .strict()
export const easelAiImageResultSchema = z
  .object({
    recordPath: z
      .string()
      .regex(/^outputs\/production-records\/[a-f0-9]{32}\.json$/)
      .optional(),
    kind: z.literal('image_generation'),
    mode: z.enum(['check', 'text2img', 'img2img', 'variations']),
    status: z.literal('passed'),
    sourceAuthority: z.string(),
    provider: z
      .object({
        configured: z.boolean(),
        host: z.string(),
        model: z.string(),
        baseUrlSource: z.string().nullable(),
        modelSource: z.string().nullable(),
        keySource: z.string().nullable(),
        detectedApiMode: z.enum(['sync', 'async']),
        apiMode: z.enum(['sync', 'async']),
        implementation: z.enum(['agnes', 'openai'])
      })
      .strict(),
    runtimeTools: productionTools,
    executedCommands: z.array(z.array(z.string())),
    artifacts: z.array(productionArtifact),
    backend: productionBackend,
    missing: z.array(z.string()).optional(),
    accessVerified: z.literal(false).optional(),
    note: z.string().optional(),
    inputInfo: z
      .object({
        prompt: z.string(),
        imagePath: z.string().nullable(),
        imageSha256: productionRawSha.nullable(),
        maskPath: z.string().nullable(),
        count: z.number().int().positive(),
        size: z.string()
      })
      .strict()
      .optional(),
    outputInfo: z.array(imageInfo).optional(),
    originalReport: z.string().optional(),
    diagnostics: z.string().optional()
  })
  .strict()
