import { z } from 'zod'
import {
  productionArtifact,
  productionBackend,
  productionMediaInfo,
  productionRawSha,
  productionTools
} from './easel-production-result-fields'

const source = z.object({ path: z.string(), sha256: productionRawSha }).strict()
export const easelShortVideoResultSchema = z
  .object({
    recordPath: z
      .string()
      .regex(/^outputs\/production-records\/[a-f0-9]{32}\.json$/)
      .optional(),
    kind: z.literal('short_video'),
    mode: z.enum(['assemble', 'selftest']),
    status: z.literal('passed'),
    sourceAuthority: z.string(),
    runtimeTools: productionTools,
    executedCommands: z.array(z.array(z.string())),
    artifacts: z.array(productionArtifact),
    backend: productionBackend,
    libassAvailable: z.boolean(),
    originalReport: z.string(),
    diagnostics: z.string(),
    selftestExitCode: z.number().int().optional(),
    inputInfo: z
      .object({
        shots: z.array(
          productionMediaInfo.extend({
            kind: z.enum(['image', 'video']),
            path: z.string(),
            sha256: productionRawSha
          })
        ),
        narration: source.nullable(),
        bgm: source.extend({ origin: z.literal('workspace-file') }).nullable(),
        subtitle: source.nullable()
      })
      .strict()
      .optional(),
    outputInfo: productionMediaInfo.extend({ path: z.string() }).optional(),
    size: z.string().optional(),
    shotCount: z.number().int().positive().optional(),
    imageMotion: z.enum(['static', 'ken-burns']).optional(),
    padMode: z.enum(['trim', 'auto', 'stretch', 'loop', 'freeze']).optional(),
    narrationDurationSeconds: z.number().nonnegative().nullable().optional(),
    autoSplitSecondsPerShot: z.number().positive().nullable().optional(),
    expectedDurationSeconds: z.number().positive().nullable().optional(),
    hasBgm: z.boolean().optional(),
    bgmOrigin: z.literal('workspace-file').nullable().optional(),
    subtitleDelivery: z.enum(['burn', 'track', 'none', 'captions']).optional(),
    subtitleBurnIn: z.boolean().optional(),
    subtitleCueCount: z.number().int().nonnegative().nullable().optional()
  })
  .strict()
