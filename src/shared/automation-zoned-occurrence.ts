import { cronDateMatches } from './automation-cron-occurrence'
import type { ParsedSchedule } from './automation-schedule-parsing'

const DAY_MS = 24 * 60 * 60 * 1000
const HOUR_MS = 60 * 60 * 1000
const MINUTE_MS = 60 * 1000
const DAY_CODES = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'] as const

function wallClock(formatter: Intl.DateTimeFormat, timestamp: number): number {
  const parts = new Map(formatter.formatToParts(timestamp).map((part) => [part.type, part.value]))
  return Date.UTC(
    Number(parts.get('year')),
    Number(parts.get('month')) - 1,
    Number(parts.get('day')),
    Number(parts.get('hour')),
    Number(parts.get('minute'))
  )
}

function candidateTimes(rule: ParsedSchedule, day: number): number[] {
  if (rule.kind === 'cron') {
    if (!cronDateMatches(rule, day)) {
      return []
    }
    return [...rule.hours].flatMap((hour) =>
      [...rule.minutes].map((minute) => day + hour * HOUR_MS + minute * MINUTE_MS)
    )
  }
  if (rule.freq === 'WEEKLY' && !rule.byDay.includes(DAY_CODES[new Date(day).getUTCDay()])) {
    return []
  }
  const hours =
    rule.freq === 'HOURLY' ? Array.from({ length: 24 }, (_, hour) => hour) : [rule.byHour]
  return hours.map((hour) => day + hour * HOUR_MS + rule.byMinute * MINUTE_MS)
}

function wallTimeInstants(
  formatter: Intl.DateTimeFormat,
  time: number,
  offsets: Set<number>,
  oncePerDay: boolean
): number[] {
  const candidates = [...offsets].map((offset) => {
    const instant = time - offset
    return { instant, wall: wallClock(formatter, instant) }
  })
  const exact = candidates
    .filter((candidate) => candidate.wall === time)
    .map((candidate) => candidate.instant)
    .sort((left, right) => left - right)
  if (!oncePerDay) {
    return exact
  }
  if (exact.length > 0) {
    return exact.slice(0, 1)
  }
  // Original daily/weekly Date.setHours picks the earlier fold and rolls a gap forward.
  const normalized = candidates
    .filter((candidate) => candidate.wall > time)
    .sort((left, right) => left.wall - right.wall)[0]
  return normalized ? [normalized.instant] : []
}

/** Converts the original parsed rule's wall times to real instants, not a second clock. */
export function scanAutomationZonedOccurrence(
  rule: ParsedSchedule,
  dtstart: number,
  anchor: number,
  timezone: string,
  direction: 1 | -1,
  scanDays: number
): number | null {
  const formatter = new Intl.DateTimeFormat('en-US-u-ca-iso8601-nu-latn', {
    timeZone: timezone,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    hourCycle: 'h23'
  })
  const wallAnchor = wallClock(formatter, Math.max(dtstart, anchor))
  let day = Math.floor(wallAnchor / DAY_MS) * DAY_MS
  for (let index = 0; index < scanDays; index += 1, day += direction * DAY_MS) {
    if (direction === -1 && day + DAY_MS < wallClock(formatter, dtstart)) {
      return null
    }
    const times = candidateTimes(rule, day).sort((left, right) => direction * (left - right))
    if (times.length === 0) {
      continue
    }
    // Adjacent days expose both offsets around DST (including half-hour changes).
    const offsets = new Set(
      [day - DAY_MS, day, day + DAY_MS].map((sample) => wallClock(formatter, sample) - sample)
    )
    const minOffset = Math.min(...offsets)
    const maxOffset = Math.max(...offsets)
    let selected: number | null = null
    for (const time of times) {
      const earliest = time - maxOffset
      const latest = time - minOffset
      if (direction === 1 ? latest <= anchor : earliest > anchor) {
        continue
      }
      if (selected !== null && (direction === 1 ? earliest >= selected : latest <= selected)) {
        break
      }
      const oncePerDay = rule.kind === 'rrule' && rule.freq !== 'HOURLY'
      for (const instant of wallTimeInstants(formatter, time, offsets, oncePerDay)) {
        if (instant < dtstart || (direction === 1 ? instant <= anchor : instant > anchor)) {
          continue
        }
        if (selected === null || (direction === 1 ? instant < selected : instant > selected)) {
          selected = instant
        }
      }
    }
    if (selected !== null) {
      return selected
    }
  }
  return null
}
