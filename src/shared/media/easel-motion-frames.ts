import { z } from 'zod'
import {
  easelMotionInputSchema,
  easelMotionCompatibilitySchema,
  easelMotionCompositionSchema
} from './easel-motion'
import {
  productionArtifact,
  productionTools,
  productionRawSha,
  productionRecordPath
} from './easel-production-result-fields'

const frame = z.number().int().nonnegative()
const path = z.string().min(1).max(4096)
export const easelMotionFramesInputSchema = z
  .object({
    projectPath: easelMotionInputSchema.shape.projectPath,
    entryPoint: easelMotionInputSchema.shape.entryPoint,
    compositionId: easelMotionInputSchema.shape.compositionId.unwrap(),
    topic: easelMotionInputSchema.shape.topic,
    renderer: z.literal('remotion').default('remotion'),
    outputPath: z
      .string()
      .regex(/^outputs\/.+\.json$/i)
      .max(4096),
    frames: z.array(frame).optional(),
    cuts: z.array(frame).optional(),
    span: z.number().int().default(4)
  })
  .strict()
  .refine((value) => Boolean(value.frames?.length || value.cuts?.length), {
    path: ['frames'],
    message: 'Provide exact zero-based frame indices or cut indices'
  })
  .refine((value) => value.cuts?.every((cut) => cut >= Math.abs(value.span)) ?? true, {
    path: ['cuts'],
    message: 'Both cut minus/plus span indices must be nonnegative'
  })

export const easelMotionFramesWriteSchema = easelMotionFramesInputSchema.safeExtend({
  operation: z.literal('motion.frames')
})
export const easelMotionFramesResultSchema = z
  .object({
    kind: z.literal('motion_frames'),
    status: z.literal('passed'),
    renderer: z.literal('remotion'),
    rendererVersion: z.string().min(1),
    inputHashes: z.record(z.string(), productionRawSha),
    runtimeTools: productionTools,
    executedCommands: z.array(z.array(z.string()).min(1)).min(1),
    compatibility: easelMotionCompatibilitySchema,
    audits: z
      .object({
        composition: easelMotionCompositionSchema,
        renderedFrames: z.array(frame).min(1),
        browserErrors: z.array(z.string()).length(0),
        semanticReview: z.literal('unverified')
      })
      .strict(),
    frames: z.array(z.object({ frame, imagePath: path }).strict()).min(1),
    cutPairs: z.array(
      z
        .object({
          cut: frame,
          span: z.number().int(),
          frames: z.tuple([frame, frame]),
          images: z.tuple([path, path])
        })
        .strict()
    ),
    transitionPairs: z.array(z.tuple([path, path])),
    artifacts: z
      .array(productionArtifact.extend({ mediaType: z.enum(['application/json', 'image/png']) }))
      .min(2),
    backend: z
      .object({
        id: z.string(),
        capability: z.literal('motion.frames'),
        sourceHashes: z.record(z.string(), productionRawSha)
      })
      .strict(),
    recordPath: productionRecordPath.optional()
  })
  .strict()
