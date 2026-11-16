import { z } from 'zod'
import {
  productionArtifact,
  productionTools,
  productionRawSha,
  productionRecordPath
} from './easel-production-result-fields'

const path = z.string().min(1).max(4096)
const region = z
  .tuple([
    z.number().int().nonnegative(),
    z.number().int().nonnegative(),
    z.number().int().positive(),
    z.number().int().positive()
  ])
  .refine(([x1, y1, x2, y2]) => x2 > x1 && y2 > y1, 'Region must have positive area')
const fields = { name: z.string().min(1).max(160), region, min: z.number().nonnegative() }
const assertion = z.discriminatedUnion('type', [
  z.object({ ...fields, type: z.literal('variance') }).strict(),
  z.object({ ...fields, type: z.literal('bright') }).strict(),
  z
    .object({
      ...fields,
      type: z.literal('color'),
      target: z.tuple([
        z.number().min(0).max(255),
        z.number().min(0).max(255),
        z.number().min(0).max(255)
      ]),
      dist: z.number().nonnegative().optional(),
      max: z.number().nonnegative().optional()
    })
    .strict()
])
export const easelVideoGatesInputSchema = z
  .object({
    outputPath: path.regex(/^outputs\/.+\.json$/),
    audioPath: path.optional(),
    audioSync: z
      .object({
        referencePath: path,
        testPath: path,
        windows: z
          .array(
            z
              .tuple([z.number().nonnegative(), z.number().nonnegative()])
              .refine(
                ([start, end]) => end - start >= 1 && end - start <= 10,
                'Sync windows must span 1 to 10 seconds'
              )
          )
          .min(1)
          .max(10),
        maxLagMs: z.number().min(1).max(500).optional(),
        toleranceMs: z.number().nonnegative().optional()
      })
      .strict()
      .refine(
        (value) => (value.toleranceMs ?? 15) <= (value.maxLagMs ?? 120),
        'Sync tolerance cannot exceed maximum lag'
      )
      .optional(),
    manifestPath: path.optional(),
    designApproval: z
      .object({ workflowRunId: path.max(200), nodeId: path.max(200) })
      .strict()
      .optional(),
    projectPath: path.optional(),
    timelinePath: path.optional(),
    layoutPath: path.optional(),
    duplicationPath: path.optional(),
    referencePath: path.optional(),
    matchPath: path.optional(),
    clipsPath: path.optional(),
    matchSheet: z.boolean().optional(),
    frameRecordId: z
      .string()
      .regex(/^[a-f0-9]{32}$/)
      .optional(),
    frameChecksPath: path.optional(),
    transitionThreshold: z.number().optional(),
    transitionPairs: z
      .array(z.tuple([path, path]))
      .min(1)
      .max(20)
      .optional(),
    frames: z
      .array(z.object({ imagePath: path, checks: z.array(assertion).min(1).max(100) }).strict())
      .min(1)
      .max(100)
      .optional()
  })
  .strict()
  .superRefine((value, context) => {
    if (Boolean(value.frameRecordId) !== Boolean(value.frameChecksPath)) {
      context.addIssue({
        code: 'custom',
        path: ['frameChecksPath'],
        message: 'Original checks.json requires an actual frameRecordId'
      })
    }
    if (value.transitionThreshold !== undefined && !value.transitionPairs?.length) {
      context.addIssue({
        code: 'custom',
        path: ['transitionThreshold'],
        message: 'Threshold requires actual transition pairs'
      })
    }
    if (
      !value.audioPath &&
      !value.audioSync &&
      !value.manifestPath &&
      !value.frames?.length &&
      !value.timelinePath &&
      !value.layoutPath &&
      !value.duplicationPath &&
      !value.matchPath &&
      !(value.frameRecordId && value.frameChecksPath) &&
      !value.transitionPairs?.length
    ) {
      context.addIssue({ code: 'custom', message: 'Select at least one gate' })
    }
    if (value.referencePath && !value.duplicationPath) {
      context.addIssue({
        code: 'custom',
        path: ['referencePath'],
        message: 'Reference requires duplication scenes'
      })
    }
    if ((value.clipsPath !== undefined || value.matchSheet !== undefined) && !value.matchPath) {
      context.addIssue({
        code: 'custom',
        path: ['matchPath'],
        message: 'Clip directory or sheet requires matching scenes'
      })
    }
    if (value.projectPath && !value.manifestPath) {
      context.addIssue({
        code: 'custom',
        path: ['projectPath'],
        message: 'Project requires a manifest'
      })
    }
    if (value.designApproval && !value.manifestPath) {
      context.addIssue({
        code: 'custom',
        path: ['designApproval'],
        message: 'Design approval requires a manifest'
      })
    }
    if ((value.frames?.reduce((count, frame) => count + frame.checks.length, 0) ?? 0) > 100) {
      context.addIssue({
        code: 'custom',
        path: ['frames'],
        message: 'At most 100 assertions per report'
      })
    }
    for (const frame of value.frames ?? []) {
      for (const check of frame.checks) {
        if (check.type === 'color' && check.max !== undefined && check.max < check.min) {
          context.addIssue({
            code: 'custom',
            path: ['frames'],
            message: 'Color maximum must be at least minimum'
          })
        }
      }
    }
  })
export const easelVideoGatesWriteSchema = easelVideoGatesInputSchema.safeExtend({
  operation: z.literal('videogates.run')
})
export const easelVideoGatesResultSchema = z
  .object({
    kind: z.literal('video_quality_check'),
    status: z.literal('passed'),
    gatesPassed: z.boolean(),
    checks: z
      .array(
        z
          .object({
            gate: z.enum([
              'completeness',
              'audio',
              'sync',
              'frame',
              'timeline',
              'layout',
              'duplication',
              'transition',
              'match'
            ]),
            inputPath: path,
            passed: z.boolean(),
            report: z.string()
          })
          .strict()
      )
      .min(1)
      .max(127),
    semanticReview: z.literal('unverified'),
    fullOriginalWorkflowVerified: z.literal(false),
    inputHashes: z.record(z.string(), productionRawSha),
    runtimeTools: productionTools,
    executedCommands: z.array(z.array(z.string())),
    scope: z.string().min(1),
    artifacts: z
      .array(
        productionArtifact.extend({
          mediaType: z.enum(['application/json', 'text/markdown', 'image/png'])
        })
      )
      .min(1)
      .max(104),
    backend: z
      .object({
        id: z.string(),
        capability: z.literal('videogates.run'),
        sourceHashes: z.record(z.string(), productionRawSha)
      })
      .strict(),
    recordPath: productionRecordPath.optional()
  })
  .strict()
  .refine(
    (value) => value.gatesPassed === value.checks.every((check) => check.passed),
    'Gate aggregate must match actual checks'
  )
