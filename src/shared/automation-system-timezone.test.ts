import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  latestAutomationOccurrenceAtOrBefore,
  nextAutomationOccurrenceAfter
} from './automation-schedule-occurrences'

afterEach(() => vi.unstubAllEnvs())

describe('automation schedule with the system timezone', () => {
  it('keeps the latest hourly occurrence in the second daylight-saving fold', () => {
    vi.stubEnv('TZ', 'America/New_York')
    const start = Date.parse('2026-11-01T04:00:00Z')
    const after = Date.parse('2026-11-01T06:45:00Z')
    expect(latestAutomationOccurrenceAtOrBefore('FREQ=HOURLY;BYMINUTE=30', start, after)).toBe(
      Date.parse('2026-11-01T06:30:00Z')
    )
    expect(nextAutomationOccurrenceAfter('FREQ=HOURLY;BYMINUTE=30', start, after)).toBe(
      Date.parse('2026-11-01T07:30:00Z')
    )
  })
  it('orders cron candidates by actual time across both daylight-saving folds', () => {
    const start = Date.parse('2026-11-01T04:00:00Z')
    expect(
      nextAutomationOccurrenceAfter(
        '45,15 1 * * *',
        start,
        Date.parse('2026-11-01T05:40:00Z'),
        'America/New_York'
      )
    ).toBe(Date.parse('2026-11-01T05:45:00Z'))
    expect(
      latestAutomationOccurrenceAtOrBefore(
        '45,15 1 * * *',
        start,
        Date.parse('2026-11-01T06:20:00Z'),
        'America/New_York'
      )
    ).toBe(Date.parse('2026-11-01T06:15:00Z'))
  })
})
