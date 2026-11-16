import { z } from 'zod'
import { easelTextResultSchemas } from './easel-text'

const scriptBase = {
  recordPath: z
    .string()
    .regex(/^outputs\/production-records\/[a-f0-9]{32}\.json$/)
    .optional(),
  skill: z.literal('video-script'),
  mode: z.enum(['short', 'long']),
  sourceAuthority: z.string(),
  targetSeconds: z.number().int().positive(),
  targetCount: z.number().int().positive(),
  speed: z.number().positive(),
  tolerance: z.number().nonnegative()
}
export const easelScriptTaskSchema = z
  .object({
    ...scriptBase,
    kind: z.literal('script_task'),
    input: z
      .object({
        topic: z.string(),
        targetSeconds: z.number().int().positive(),
        mode: z.enum(['short', 'long']),
        platform: z.string().nullable(),
        contentType: z.string().nullable(),
        tone: z.string().nullable(),
        keyPoints: z.string()
      })
      .strict(),
    profile: z.string().nullable(),
    prompt: z.string(),
    skillSha256: z.string().regex(/^sha256:[a-f0-9]{64}$/),
    references: z.array(z.json()),
    missingReferences: z.array(z.string()),
    expectedOutputs: z.object({ script: z.string(), narration: z.string() }).strict()
  })
  .strict()
export const easelScriptCheckSchema = z
  .object({
    ...scriptBase,
    kind: z.literal('script_check'),
    status: z.enum(['passed', 'failed']),
    exitCode: z.union([z.literal(0), z.literal(1)]),
    scriptPath: z.string(),
    scriptSha256: z.string().regex(/^sha256:[a-f0-9]{64}$/),
    narration: z
      .object({
        origin: z.string(),
        path: z.string().min(1).optional(),
        sha256: z
          .string()
          .regex(/^sha256:[a-f0-9]{64}$/)
          .optional(),
        characters: z.number().int().nonnegative(),
        lines: z.number().int().nonnegative(),
        check: easelTextResultSchemas[1].shape.check
      })
      .strict()
      .refine(
        (source) =>
          (source.path === undefined && source.sha256 === undefined) ||
          (source.origin === 'narration-file' &&
            source.path !== undefined &&
            source.sha256 !== undefined),
        'Narration file provenance requires both path and SHA256 with narration-file origin'
      ),
    timecodes: z
      .object({
        count: z.number().int().nonnegative(),
        spans: z.array(z.tuple([z.number(), z.number()])),
        monotonic: z.boolean(),
        coverageSeconds: z.number().nullable(),
        coversTarget: z.boolean()
      })
      .strict(),
    hook: z
      .object({ variants: z.array(z.string()).optional(), stages: z.array(z.string()).optional() })
      .strict(),
    rhythmBreaks: z
      .object({
        count: z.number().int().nonnegative(),
        required: z.number().int().positive(),
        cadenceSeconds: z.number().positive()
      })
      .strict(),
    callToAction: z.boolean(),
    forbiddenEndings: z.array(z.string()),
    required: z.record(z.string(), z.boolean()),
    advisories: z.array(z.string()),
    note: z.string()
  })
  .strict()
