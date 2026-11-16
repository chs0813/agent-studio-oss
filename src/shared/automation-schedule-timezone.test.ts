import { describe, expect, it } from 'vitest'
import {
  latestAutomationOccurrenceAtOrBefore,
  nextAutomationOccurrenceAfter
} from './automation-schedule-occurrences'

const epoch = (iso: string): number => Date.parse(iso)
const start = epoch('2026-01-01T00:00:00Z')

describe('automation occurrence timezone', () => {
  it.each(['30 9 * * 1-5', 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;BYHOUR=9;BYMINUTE=30'])(
    'runs Taipei weekdays independently of the process timezone: %s',
    (schedule) => {
      const after = epoch('2026-11-01T12:00:00Z')
      expect(nextAutomationOccurrenceAfter(schedule, start, after, 'Asia/Taipei')).toBe(
        epoch('2026-11-02T01:30:00Z')
      )
      expect(latestAutomationOccurrenceAtOrBefore(schedule, start, after, 'Asia/Taipei')).toBe(
        epoch('2026-10-30T01:30:00Z')
      )
    }
  )

  it('keeps Friday 17:00 in the configured zone and honors dtstart', () => {
    expect(nextAutomationOccurrenceAfter('0 17 * * 5', start, start, 'Asia/Taipei')).toBe(
      epoch('2026-01-02T09:00:00Z')
    )
    const dtstart = epoch('2026-11-02T01:30:30Z')
    expect(nextAutomationOccurrenceAfter('30 9 * * *', dtstart, start, 'Asia/Taipei')).toBe(
      epoch('2026-11-03T01:30:00Z')
    )
    expect(
      latestAutomationOccurrenceAtOrBefore('30 9 * * *', dtstart, dtstart, 'Asia/Taipei')
    ).toBeNull()
  })

  it.each(['30 2 * * *'])('skips nonexistent DST wall time: %s', (schedule) => {
    expect(
      nextAutomationOccurrenceAfter(
        schedule,
        start,
        epoch('2026-03-08T05:00:00Z'),
        'America/New_York'
      )
    ).toBe(epoch('2026-03-09T06:30:00Z'))
  })

  it('retains daily RRULE normalization through missing and repeated wall times', () => {
    expect(
      nextAutomationOccurrenceAfter(
        'FREQ=DAILY;BYHOUR=2;BYMINUTE=30',
        start,
        epoch('2026-03-08T05:00:00Z'),
        'America/New_York'
      )
    ).toBe(epoch('2026-03-08T07:30:00Z'))
    const schedule = 'FREQ=DAILY;BYHOUR=1;BYMINUTE=30'
    const first = epoch('2026-11-01T05:30:00Z')
    expect(
      nextAutomationOccurrenceAfter(
        schedule,
        start,
        epoch('2026-11-01T04:00:00Z'),
        'America/New_York'
      )
    ).toBe(first)
    expect(nextAutomationOccurrenceAfter(schedule, start, first, 'America/New_York')).toBe(
      epoch('2026-11-02T06:30:00Z')
    )
    expect(
      latestAutomationOccurrenceAtOrBefore(
        schedule,
        start,
        epoch('2026-11-01T06:30:00Z'),
        'America/New_York'
      )
    ).toBe(first)
  })

  it('visits both repeated DST instants once and advances past the second', () => {
    const schedule = '30 1 * * *'
    const first = nextAutomationOccurrenceAfter(
      schedule,
      start,
      epoch('2026-11-01T04:00:00Z'),
      'America/New_York'
    )
    const second = nextAutomationOccurrenceAfter(schedule, start, first, 'America/New_York')
    expect(first).toBe(epoch('2026-11-01T05:30:00Z'))
    expect(second).toBe(epoch('2026-11-01T06:30:00Z'))
    expect(nextAutomationOccurrenceAfter(schedule, start, second, 'America/New_York')).toBe(
      epoch('2026-11-02T06:30:00Z')
    )
    expect(latestAutomationOccurrenceAtOrBefore(schedule, start, second, 'America/New_York')).toBe(
      second
    )
  })

  it('preserves hourly minutes in fractional-offset zones', () => {
    expect(
      nextAutomationOccurrenceAfter('FREQ=HOURLY;BYMINUTE=5', start, start, 'Asia/Kathmandu')
    ).toBe(epoch('2026-01-01T00:20:00Z'))
  })

  it('retains cron OR-day matching and the existing leap-century horizon', () => {
    expect(nextAutomationOccurrenceAfter('0 9 2 * 5', start, start, 'Asia/Taipei')).toBe(
      epoch('2026-01-02T01:00:00Z')
    )
    const anchor = epoch('2096-02-29T12:00:00Z')
    expect(nextAutomationOccurrenceAfter('0 9 29 2 *', start, anchor, 'Asia/Taipei')).toBe(
      epoch('2104-02-29T01:00:00Z')
    )
  })

  it('rejects an invalid explicit zone instead of scheduling in the machine zone', () => {
    expect(() => nextAutomationOccurrenceAfter('0 9 * * *', start, start, 'invalid/zone')).toThrow()
  })

  it('matches original daily/weekly RRULE behavior when the configured zone is the process zone', () => {
    const timezone = new Intl.DateTimeFormat().resolvedOptions().timeZone
    for (const schedule of [
      'FREQ=DAILY;BYHOUR=2;BYMINUTE=30',
      'FREQ=WEEKLY;BYDAY=SU;BYHOUR=1;BYMINUTE=30'
    ]) {
      for (const anchor of [epoch('2026-03-08T08:00:00Z'), epoch('2026-11-01T08:00:00Z')]) {
        expect(nextAutomationOccurrenceAfter(schedule, start, anchor, timezone)).toBe(
          nextAutomationOccurrenceAfter(schedule, start, anchor)
        )
        expect(latestAutomationOccurrenceAtOrBefore(schedule, start, anchor, timezone)).toBe(
          latestAutomationOccurrenceAtOrBefore(schedule, start, anchor)
        )
      }
    }
  })
})
