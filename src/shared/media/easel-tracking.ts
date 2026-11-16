import { z } from 'zod'
import {
  productionArtifact,
  productionRecordPath,
  productionRawSha
} from './easel-production-result-fields'

const workspacePath = z
  .string()
  .min(1)
  .max(4000)
  .refine(
    (value) =>
      !value.startsWith('/') &&
      !value.includes('\\') &&
      !value.includes(':') &&
      !value.includes('\0') &&
      !value.split('/').some((part) => ['', '.', '..'].includes(part))
  )
const reportPath = workspacePath.refine(
  (value) =>
    value.startsWith('outputs/') &&
    value.endsWith('.json') &&
    !value.split('/')[1]?.startsWith('_') &&
    !value.split('/')[1]?.startsWith('.') &&
    !value.startsWith('outputs/production-records/')
)
const name = z
  .string()
  .min(1)
  .max(160)
  .refine(
    (value) =>
      value.trim() === value &&
      value.normalize('NFC') === value &&
      !/^[._]|[\\/<>:"|?*]|[. ]$/.test(value) &&
      !Array.from(value).some((character) => character.charCodeAt(0) < 32) &&
      !/^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i.test(value.split('.')[0] ?? '')
  )
const calendarDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    const date = new Date(`${value}T00:00:00Z`)
    return (
      !value.startsWith('0000') &&
      Number.isFinite(date.getTime()) &&
      date.toISOString().slice(0, 10) === value
    )
  })
const count = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)
const modes = ['snapshot', 'trend', 'lifecycle', 'export-followers'] as const
const base = z
  .object({
    mode: z.enum(modes),
    profile: name.optional(),
    platform: name.optional(),
    outputPath: reportPath,
    sourceDescription: z.string().trim().min(1).max(2000),
    date: calendarDate.optional(),
    followers: count.optional(),
    totalLikes: count.optional(),
    totalPosts: count.optional(),
    postsPath: workspacePath.optional(),
    metric: z
      .enum(['followers', 'total_likes', 'total_posts', 'likes', 'collects', 'comments', 'shares'])
      .optional(),
    since: calendarDate.optional(),
    until: calendarDate.optional(),
    postTitle: z.string().trim().min(1).max(500).optional(),
    followerPath: reportPath.optional()
  })
  .strict()

function options(value: z.infer<typeof base>): boolean {
  const allowed: Record<typeof value.mode, string[]> = {
    snapshot: ['date', 'followers', 'totalLikes', 'totalPosts', 'postsPath'],
    trend: ['metric', 'since', 'until'],
    lifecycle: ['metric', 'postTitle'],
    'export-followers': ['followerPath']
  }
  const specific = [
    'date',
    'followers',
    'totalLikes',
    'totalPosts',
    'postsPath',
    'metric',
    'since',
    'until',
    'postTitle',
    'followerPath'
  ]
  if (
    Object.entries(value).some(
      ([key, field]) =>
        field !== undefined && specific.includes(key) && !allowed[value.mode].includes(key)
    )
  ) {
    return false
  }
  if (
    value.mode === 'snapshot' &&
    (!value.platform ||
      [value.followers, value.totalLikes, value.totalPosts, value.postsPath].every(
        (field) => field === undefined
      ))
  ) {
    return false
  }
  if (value.mode === 'lifecycle' && !value.postTitle) {
    return false
  }
  if (
    value.mode === 'export-followers' &&
    (!value.followerPath || value.followerPath === value.outputPath)
  ) {
    return false
  }
  if (value.since && value.until && value.since > value.until) {
    return false
  }
  if (
    value.metric &&
    !(
      value.mode === 'trend'
        ? ['followers', 'total_likes', 'total_posts']
        : ['likes', 'collects', 'comments', 'shares']
    ).includes(value.metric)
  ) {
    return false
  }
  return true
}
export const easelTrackingInputSchema = base.refine(
  options,
  'Invalid option for this tracking mode'
)
export const easelTrackingWriteSchema = base
  .extend({ operation: z.literal('tracking.run') })
  .refine(options, 'Invalid option for this tracking mode')
export const easelTrackingResultSchema = z
  .object({
    kind: z.literal('tracking_report'),
    mode: z.enum(modes),
    profile: z.string().nullable(),
    platform: z.string().nullable(),
    sourceDescription: z.string(),
    requiresNetwork: z.literal(false),
    snapshotPath: z.string().nullable(),
    inputHashes: z.record(z.string(), productionRawSha),
    sourceHashes: z.record(z.string(), productionRawSha),
    analysis: z.record(z.string(), z.json()),
    limitations: z.array(z.string()),
    artifacts: z
      .array(
        productionArtifact.omit({ mediaType: true }).extend({
          mediaType: z.literal('application/json')
        })
      )
      .min(1)
      .max(2),
    recordPath: productionRecordPath.optional()
  })
  .strict()

export const easelAnalyticsWorkspacePath = workspacePath
export const easelAnalyticsReportPath = reportPath
export const easelAnalyticsProfileName = name
