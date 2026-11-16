import { z } from 'zod'
import {
  productionArtifact,
  productionTools,
  productionRawSha,
  productionRecordPath
} from './easel-production-result-fields'

export const easelMotionInputSchema = z
  .object({
    projectPath: z.string().min(1).max(4096),
    outputPath: z
      .string()
      .regex(/^outputs\/.+\.mp4$/i)
      .max(4096),
    topic: z.string().min(1).max(160).optional(),
    renderer: z.enum(['hyperframes', 'remotion']).optional(),
    entryPoint: z.string().min(1).max(4096).optional(),
    compositionId: z
      .string()
      .regex(/^[a-zA-Z0-9-]{1,120}$/)
      .optional(),
    fps: z.number().int().min(1).max(60).default(30),
    quality: z.enum(['draft', 'standard', 'high']).default('standard')
  })
  .strict()
  .refine((value) => value.renderer !== 'remotion' || Boolean(value.compositionId), {
    path: ['compositionId'],
    message: 'Remotion needs a composition ID'
  })
export const easelMotionWriteSchema = easelMotionInputSchema.safeExtend({
  operation: z.literal('motion.render')
})

const audit = z.object({ ok: z.literal(true), errorCount: z.literal(0) }).catchall(z.unknown())
const hyperframesResult = z
  .object({
    kind: z.literal('motion_video'),
    status: z.literal('passed'),
    rendererVersion: z.string().min(1),
    inputHashes: z.record(z.string(), productionRawSha),
    runtimeTools: productionTools,
    executedCommands: z.array(z.array(z.string())),
    audits: z
      .object({
        lint: audit,
        check: z
          .object({
            ok: z.literal(true),
            browserSkipped: z.literal(false),
            lint: audit,
            runtime: audit,
            layout: audit,
            motion: audit,
            contrast: audit
          })
          .catchall(z.unknown())
      })
      .strict(),
    diagnostics: z.string(),
    outputInfo: z
      .object({
        width: z.number().int().positive(),
        height: z.number().int().positive(),
        durationSeconds: z.number().positive(),
        hasAudio: z.boolean()
      })
      .strict(),
    artifacts: z.array(productionArtifact).length(1),
    backend: z
      .object({
        id: z.string(),
        capability: z.literal('motion.render'),
        sourceHashes: z.record(z.string(), productionRawSha)
      })
      .strict(),
    recordPath: productionRecordPath.optional()
  })
  .strict()

const remotionResult = hyperframesResult.extend({
  renderer: z.literal('remotion'),
  audits: z
    .object({
      composition: z
        .object({
          id: z.string(),
          width: z.number().int().positive(),
          height: z.number().int().positive(),
          fps: z.number().positive(),
          durationInFrames: z.number().int().positive()
        })
        .strict(),
      previewFrame: z.number().int().nonnegative(),
      browserErrors: z.array(z.string()).length(0),
      semanticReview: z.literal('unverified')
    })
    .strict(),
  compatibility: z.array(
    z
      .object({
        sourcePath: z.string(),
        inputSha256: productionRawSha,
        stagedSha256: productionRawSha,
        reason: z.string()
      })
      .strict()
  ),
  artifacts: z.array(productionArtifact).length(2)
})

export const easelMotionResultSchema = z.union([hyperframesResult, remotionResult])
export const easelMotionCompatibilitySchema = remotionResult.shape.compatibility
export const easelMotionCompositionSchema = remotionResult.shape.audits.shape.composition
