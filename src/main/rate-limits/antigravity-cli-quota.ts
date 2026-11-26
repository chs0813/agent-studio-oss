import { runProcess } from '../../shared/child-process/run-process'
import { tmpdir } from 'node:os'
import { z } from 'zod'
import type {
  ProviderRateLimits,
  RateLimitBucket,
  RateLimitWindow
} from '../../shared/rate-limit-types'
import { antigravityCliPath } from './antigravity-keychain-token'

const QUOTA_TIMEOUT_MS = 30_000
const FIVE_HOURS = 300
const WEEK = 10080

const BucketSchema = z.object({
  window: z.string(),
  remaining_fraction: z.number(),
  reset_time: z.string().optional()
})
const QuotaOutputSchema = z.object({
  status: z.literal('SUCCESS'),
  command: z.object({
    data: z.object({
      groups: z.array(z.object({ name: z.string(), buckets: z.array(BucketSchema) }))
    })
  })
})

type Bucket = z.infer<typeof BucketSchema>
type Group = { name: string; buckets: Bucket[] }

/** Antigravity's own models; the other groups are partner models it also serves. */
const GEMINI_GROUP = 'gemini models'

const WINDOWS = [
  { kind: '5h', minutes: FIVE_HOURS, label: '5h' },
  { kind: 'weekly', minutes: WEEK, label: 'wk' }
] as const

/** "Claude and GPT models" -> "Claude/GPT", "Gemini 4 Argon" stays. */
function groupLabel(name: string): string {
  return name
    .replace(/\s+models$/iu, '')
    .replace(/\s+and\s+/giu, '/')
    .trim()
}

/** Every window of the partner model groups, named by group, for the detail view. */
function partnerBuckets(groups: Group[]): RateLimitBucket[] {
  return groups.flatMap((group) =>
    WINDOWS.flatMap(({ kind, minutes, label }) => {
      const window = windowOf(group.buckets, kind, minutes)
      return window ? [{ ...window, name: `${groupLabel(group.name)} ${label}` }] : []
    })
  )
}

export type AntigravityCliQuotaDeps = {
  cliPath: () => string | null
  run: (program: string, args: string[]) => Promise<string>
}

function runQuota(program: string, args: string[]): Promise<string> {
  // Why: a temporary cwd keeps the CLI from opening a project in whatever folder Studio runs in.
  return stdoutOf({
    program,
    args,
    cwd: tmpdir(),
    timeoutMs: QUOTA_TIMEOUT_MS,
    maxOutputBytes: 1024 * 1024
  })
}

/** Stdout of a clean exit; a failure, signal or timeout rejects like execFile did. */
async function stdoutOf(spec: Parameters<typeof runProcess>[0]): Promise<string> {
  const result = await runProcess(spec)
  if (result.code !== 0 || result.timedOut) {
    throw new Error(
      `${spec.program} exited ${result.timedOut ? 'on timeout' : String(result.code)}`
    )
  }
  return result.stdout
}

const defaultDeps: AntigravityCliQuotaDeps = { cliPath: antigravityCliPath, run: runQuota }

/** The most used bucket of one window kind. */
function windowOf(buckets: Bucket[], kind: string, windowMinutes: number): RateLimitWindow | null {
  const tightest = buckets
    .filter((bucket) => bucket.window === kind)
    .toSorted((a, b) => a.remaining_fraction - b.remaining_fraction)[0]
  if (!tightest) {
    return null
  }
  const resetsAt = tightest.reset_time ? Date.parse(tightest.reset_time) || null : null
  return {
    usedPercent: Math.round((1 - tightest.remaining_fraction) * 100),
    windowMinutes,
    resetsAt,
    resetDescription: resetsAt
      ? new Date(resetsAt).toLocaleString(undefined, {
          weekday: windowMinutes > 1440 ? 'short' : undefined,
          hour: 'numeric',
          minute: '2-digit'
        })
      : null
  }
}

/**
 * Antigravity quota as the CLI's own `/quota` reports it. Every model group has its own limits:
 * the Gemini group is Antigravity's own quota and is the headline, while partner groups (Claude
 * and GPT, Argon) are listed by name. Answered locally by print mode, so it spends no model
 * quota. Null when the CLI is missing or its answer is not understood.
 */
export async function fetchAntigravityCliQuota(
  deps: AntigravityCliQuotaDeps = defaultDeps
): Promise<ProviderRateLimits | null> {
  const cli = deps.cliPath()
  if (!cli) {
    return null
  }
  let output: string
  try {
    output = await deps.run(cli, ['-p=/quota', '--output-format', 'json'])
  } catch {
    return null
  }
  const lastLine = output.trim().split('\n').at(-1) ?? ''
  let json: unknown
  try {
    json = JSON.parse(lastLine)
  } catch {
    return null
  }
  const parsed = QuotaOutputSchema.safeParse(json)
  if (!parsed.success) {
    return null
  }
  const groups = parsed.data.command.data.groups
  const gemini =
    groups.find((group) => group.name.trim().toLowerCase() === GEMINI_GROUP) ?? groups[0]
  if (!gemini) {
    return null
  }
  return {
    provider: 'antigravity',
    session: windowOf(gemini.buckets, '5h', FIVE_HOURS),
    weekly: windowOf(gemini.buckets, 'weekly', WEEK),
    buckets: partnerBuckets(groups.filter((group) => group !== gemini)),
    updatedAt: Date.now(),
    error: null,
    status: 'ok'
  }
}
