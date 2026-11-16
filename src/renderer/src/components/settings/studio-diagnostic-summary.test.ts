import { describe, expect, it } from 'vitest'
import type { StudioDiagnosticEntry } from '../../../../shared/studio-diagnostic-types'
import { summarizeStudioDiagnostics } from './studio-diagnostic-summary'

function entry(
  id: string,
  durationMs: number | null,
  fields: Readonly<Record<string, string>> = {}
): StudioDiagnosticEntry {
  return { id, name: 'native_chat.turn', at: '2026-09-24T00:00:00.000Z', durationMs, fields }
}

describe('summarizeStudioDiagnostics', () => {
  it('summarizes only the current matched sample and labels the fetched sample separately', () => {
    const summary = summarizeStudioDiagnostics(9, [
      entry('a', 100, { phase: 'discover', status: 'ok' }),
      entry('b', 300, { phase: 'discover', has_error: 'true' }),
      entry('c', 800, { phase: 'deliver', error_code: 'provider_timeout' }),
      entry('d', null, { outcome: 'success' })
    ])

    expect(summary).toEqual({
      sampleCount: 9,
      matchedCount: 4,
      failureCount: 2,
      unconfirmedCount: 0,
      timedCount: 3,
      averageDurationMs: 400,
      p95DurationMs: 800,
      phaseAverages: [
        { phase: 'deliver', averageDurationMs: 800, count: 1 },
        { phase: 'discover', averageDurationMs: 200, count: 2 }
      ]
    })
  })

  it('does not treat successful status fields or invalid durations as failures or timing data', () => {
    const summary = summarizeStudioDiagnostics(2, [
      entry('a', Number.NaN, { status: 'completed', error_code: 'none' }),
      entry('b', -1, { result: 'ok' })
    ])

    expect(summary.failureCount).toBe(0)
    expect(summary.timedCount).toBe(0)
    expect(summary.averageDurationMs).toBeNull()
    expect(summary.p95DurationMs).toBeNull()
  })

  it('separates unknown outcomes from confirmed failures', () => {
    const summary = summarizeStudioDiagnostics(2, [
      entry('a', 40, { outcome: 'unknown', error_code: 'none' }),
      entry('b', 20, { result: 'failed' })
    ])
    expect(summary.unconfirmedCount).toBe(1)
    expect(summary.failureCount).toBe(1)
  })
})
