import { z } from 'zod'
import {
  productionArtifact,
  productionRecordPath,
  productionRawSha
} from './easel-production-result-fields'

const path = z
  .string()
  .min(1)
  .max(4000)
  .refine(
    (value) =>
      !value.startsWith('/') &&
      !value.includes('\\') &&
      !value.includes(':') &&
      !value.includes('\0') &&
      !value.split('/').includes('..'),
    'Use a relative workspace path'
  )
const base = z
  .object({
    mode: z.enum(['roi', 'score', 'postmortem', 'comments', 'review']),
    inputPath: path,
    outputPath: path.refine(
      (value) =>
        value.startsWith('outputs/') &&
        value.endsWith('.json') &&
        !value.split('/')[1]?.startsWith('_') &&
        !value.split('/')[1]?.startsWith('.') &&
        !value.startsWith('outputs/production-records/')
    ),
    sourceDescription: z.string().trim().min(1).max(2000),
    account: z.string().trim().min(1).max(2000).optional(),
    period: z.string().trim().min(1).max(2000).optional(),
    topPct: z.number().positive().max(100).optional(),
    metric: z.string().min(1).max(128).optional(),
    threshold: z.number().optional(),
    dimensions: z
      .array(
        z
          .string()
          .trim()
          .min(1)
          .max(128)
          .refine((v) => !v.includes(','))
      )
      .min(1)
      .max(10)
      .optional(),
    cross: z
      .array(
        z
          .string()
          .trim()
          .min(1)
          .max(128)
          .refine((v) => !v.includes(','))
      )
      .length(2)
      .optional(),
    column: z.string().trim().min(1).max(128).optional(),
    top: z.number().int().min(1).max(100).optional()
  })
  .strict()
function modeOptions(value: z.infer<typeof base>): boolean {
  const allowed: Record<typeof value.mode, string[]> = {
    roi: [],
    score: ['topPct'],
    postmortem: ['topPct', 'metric', 'threshold', 'dimensions', 'cross'],
    comments: ['column', 'top'],
    review: []
  }
  return ['topPct', 'metric', 'threshold', 'dimensions', 'cross', 'column', 'top'].every(
    (key) => !(key in value) || allowed[value.mode].includes(key)
  )
}
// Keep one operation shape in the shared union; runtime checks retain per-mode strictness.
export const easelAttributionWriteSchema = base
  .extend({ operation: z.literal('attribution.run') })
  .refine(modeOptions, 'Unexpected option for this attribution mode')
export const easelAttributionInputSchema = base.refine(
  modeOptions,
  'Unexpected option for this attribution mode'
)
export const easelAttributionResultSchema = z
  .object({
    kind: z.literal('attribution_report'),
    mode: z.enum(['roi', 'score', 'postmortem', 'comments', 'review']),
    inputPath: z.string(),
    inputSha256: z.string().regex(/^sha256:[a-f0-9]{64}$/),
    sourceDescription: z.string(),
    account: z.string().nullable(),
    period: z.string().nullable(),
    requiresNetwork: z.literal(false),
    sourceHashes: z.record(z.string(), productionRawSha),
    analysis: z.record(z.string(), z.json()),
    limitations: z.array(z.string()),
    artifacts: z
      .array(
        productionArtifact
          .omit({ mediaType: true })
          .extend({ mediaType: z.literal('application/json') })
      )
      .length(1),
    recordPath: productionRecordPath.optional()
  })
  .strict()
