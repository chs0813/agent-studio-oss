import type { ParsedCron } from './automation-schedule-parsing'

const DAY_MS = 24 * 60 * 60 * 1000
const CRON_SCAN_DAYS = 9 * 366

export function cronDateMatches(rule: ParsedCron, timestamp: number): boolean {
  const date = new Date(timestamp)
  if (!rule.months.has(date.getUTCMonth() + 1)) {
    return false
  }
  const dayOfMonthMatches = rule.daysOfMonth.has(date.getUTCDate())
  const dayOfWeekMatches = rule.daysOfWeek.has(date.getUTCDay())
  if (rule.dayOfMonthRestricted && rule.dayOfWeekRestricted) {
    return dayOfMonthMatches || dayOfWeekMatches
  }
  return dayOfMonthMatches && dayOfWeekMatches
}

export function cronHasPossibleOccurrence(rule: ParsedCron, anchor: number): boolean {
  let day = Math.floor(anchor / DAY_MS) * DAY_MS
  for (let i = 0; i < CRON_SCAN_DAYS; i += 1) {
    if (cronDateMatches(rule, day)) {
      return true
    }
    day += DAY_MS
  }
  return false
}
