import type { StudioDiagnosticEntry } from '../../../../shared/studio-diagnostic-types'

const FAILURE_VALUES = new Set([
  'error',
  'failed',
  'failure',
  'fatal',
  'rejected',
  'timed_out',
  'timeout',
  'unavailable'
])

function entryFailed(entry: StudioDiagnosticEntry): boolean {
  if (entry.fields.has_error === 'true') {
    return true
  }
  if (entry.fields.error_code && entry.fields.error_code !== 'none') {
    return true
  }
  return ['status', 'state', 'outcome', 'result'].some((key) => {
    const value = entry.fields[key]?.toLowerCase()
    return value ? FAILURE_VALUES.has(value) : false
  })
}

function percentile95(values: readonly number[]): number | null {
  if (values.length === 0) {
    return null
  }
  const sorted = [...values].sort((left, right) => left - right)
  return sorted[Math.ceil(sorted.length * 0.95) - 1] ?? null
}

export type StudioDiagnosticSummary = Readonly<{
  sampleCount: number
  matchedCount: number
  failureCount: number
  unconfirmedCount: number
  timedCount: number
  averageDurationMs: number | null
  p95DurationMs: number | null
  phaseAverages: readonly Readonly<{ phase: string; averageDurationMs: number; count: number }>[]
}>

export function summarizeStudioDiagnostics(
  sampleCount: number,
  entries: readonly StudioDiagnosticEntry[]
): StudioDiagnosticSummary {
  const durations = entries.flatMap((entry) =>
    entry.durationMs !== null && Number.isFinite(entry.durationMs) && entry.durationMs >= 0
      ? [entry.durationMs]
      : []
  )
  const phaseDurations = new Map<string, number[]>()
  for (const entry of entries) {
    if (
      !entry.fields.phase ||
      entry.durationMs === null ||
      !Number.isFinite(entry.durationMs) ||
      entry.durationMs < 0
    ) {
      continue
    }
    const bucket = phaseDurations.get(entry.fields.phase) ?? []
    bucket.push(entry.durationMs)
    phaseDurations.set(entry.fields.phase, bucket)
  }
  const phaseAverages = [...phaseDurations.entries()]
    .map(([phase, phaseValues]) => ({
      phase,
      averageDurationMs: phaseValues.reduce((sum, value) => sum + value, 0) / phaseValues.length,
      count: phaseValues.length
    }))
    .sort((left, right) => right.averageDurationMs - left.averageDurationMs)
    .slice(0, 3)

  return {
    sampleCount,
    matchedCount: entries.length,
    failureCount: entries.filter(entryFailed).length,
    unconfirmedCount: entries.filter((entry) =>
      ['status', 'state', 'outcome', 'result'].some(
        (key) => entry.fields[key]?.toLowerCase() === 'unknown'
      )
    ).length,
    timedCount: durations.length,
    averageDurationMs:
      durations.length > 0
        ? durations.reduce((sum, value) => sum + value, 0) / durations.length
        : null,
    p95DurationMs: percentile95(durations),
    phaseAverages
  }
}
