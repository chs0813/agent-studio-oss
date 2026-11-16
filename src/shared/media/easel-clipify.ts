import { z } from 'zod'
import { productionRawSha, productionRecordPath } from './easel-production-result-fields'
import {
  easelClipifyProbeInputSchema,
  easelClipifyRenderInputSchema,
  easelClipifyVideoResultFields
} from './easel-clipify-video'

const path = z.string().min(1).max(4096)
const exportFields = {
  outputPath: path.optional(),
  topic: z.string().min(1).max(160).optional()
}
const inputs = [
  z
    .object({
      mode: z.literal('analyze'),
      leftMotionPath: path,
      rightMotionPath: path,
      minDuration: z.number().positive().optional(),
      ...exportFields
    })
    .strict(),
  z
    .object({
      mode: z.literal('pan'),
      segmentsPath: path,
      leftX: z.number().int().nonnegative(),
      rightX: z.number().int().nonnegative(),
      ...exportFields
    })
    .strict(),
  z
    .object({
      mode: z.literal('captions'),
      transcriptPath: path,
      style: z.enum(['opus', 'karaoke', 'minimal']).optional(),
      ...exportFields
    })
    .strict(),
  z
    .object({
      mode: z.literal('align'),
      clipPcmPath: path,
      sourcePcmPath: path,
      windowOffsetSeconds: z.number().nonnegative().optional(),
      ...exportFields
    })
    .strict(),
  easelClipifyProbeInputSchema,
  easelClipifyRenderInputSchema
] as const
export const easelClipifyInputSchema = z.discriminatedUnion('mode', inputs)
export const easelClipifyWriteSchema = z.discriminatedUnion('mode', [
  inputs[0].extend({ operation: z.literal('clipify.run') }),
  inputs[1].extend({ operation: z.literal('clipify.run') }),
  inputs[2].extend({ operation: z.literal('clipify.run') }),
  inputs[3].extend({ operation: z.literal('clipify.run') }),
  inputs[4].safeExtend({ operation: z.literal('clipify.run') }),
  inputs[5].safeExtend({ operation: z.literal('clipify.run') })
])
export const easelClipifyResultSchema = z
  .object({
    kind: z.literal('clipify'),
    mode: z.enum(['analyze', 'pan', 'captions', 'align', 'probe', 'render']),
    status: z.literal('passed'),
    sourceAuthority: z.string(),
    recordPath: productionRecordPath.optional(),
    parameters: z.record(z.string(), z.union([z.string(), z.number()])),
    sources: z.array(z.object({ path: z.string(), sha256: productionRawSha }).strict()),
    executedCommands: z.array(z.array(z.string())),
    originalReport: z.string(),
    stdoutTruncated: z.boolean(),
    diagnostics: z.string(),
    ...easelClipifyVideoResultFields,
    motionSamples: z.number().int().positive().optional(),
    motionTieFallback: z.boolean().optional(),
    wordCount: z.number().int().positive().optional(),
    alignmentOffsetSeconds: z.number().nonnegative().optional(),
    alignmentMemory: z
      .object({
        estimatedWorkingBytes: z.number().int().positive(),
        availableBytes: z.number().int().positive(),
        pressure: z.enum(['normal', 'unmeasured'])
      })
      .strict()
      .optional(),
    backend: z
      .object({
        id: z.string(),
        capability: z.literal('clipify.run'),
        sourceHashes: z.record(z.string(), productionRawSha)
      })
      .strict(),
    artifacts: z.array(
      z
        .object({
          path: z.string().regex(/^outputs\//),
          sha256: z.string().regex(/^sha256:[a-f0-9]{64}$/),
          bytes: z.number().int().positive(),
          mediaType: z.enum([
            'application/json',
            'text/plain',
            'text/x-ssa',
            'image/png',
            'video/mp4'
          ])
        })
        .strict()
    )
  })
  .strict()
