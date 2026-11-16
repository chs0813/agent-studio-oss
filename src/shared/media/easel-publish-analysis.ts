import { z } from 'zod'
import {
  easelAnalyticsWorkspacePath,
  easelAnalyticsReportPath,
  easelAnalyticsProfileName
} from './easel-tracking'
import {
  productionArtifact,
  productionRecordPath,
  productionRawSha
} from './easel-production-result-fields'

const modes = ['time', 'tags', 'types', 'growth', 'all'] as const
const base = z
  .object({
    mode: z.enum(modes),
    inputPath: easelAnalyticsWorkspacePath.optional(),
    followerPath: easelAnalyticsWorkspacePath.optional(),
    profile: easelAnalyticsProfileName.optional(),
    timeZone: z.string().trim().min(1).max(100).optional(),
    outputPath: easelAnalyticsReportPath,
    sourceDescription: z.string().trim().min(1).max(2000)
  })
  .strict()
function followerOption(value: z.infer<typeof base>): boolean {
  return value.followerPath === undefined || value.mode === 'growth'
}
export const easelPublishAnalysisInputSchema = base.refine(
  followerOption,
  'followerPath applies to growth mode only'
)
export const easelPublishAnalysisWriteSchema = base
  .extend({ operation: z.literal('publish-analysis.run') })
  .refine(followerOption, 'followerPath applies to growth mode only')
export const easelPublishAnalysisResultSchema = z
  .object({
    kind: z.literal('publish_analysis_report'),
    mode: z.enum(modes),
    inputPath: z.string(),
    inputSha256: z.string().regex(/^sha256:[a-f0-9]{64}$/),
    followerPath: z.string().nullable(),
    followerSha256: z
      .string()
      .regex(/^sha256:[a-f0-9]{64}$/)
      .nullable(),
    profile: z.string().nullable(),
    timeZone: z.string().nullable(),
    requiresNetwork: z.literal(false),
    sourceDescription: z.string(),
    analysis: z.record(z.string(), z.json()),
    limitations: z.array(z.string()),
    sourceHashes: z.record(z.string(), productionRawSha),
    artifacts: z
      .array(
        productionArtifact.omit({ mediaType: true }).extend({
          mediaType: z.literal('application/json')
        })
      )
      .length(1),
    recordPath: productionRecordPath.optional()
  })
  .strict()
