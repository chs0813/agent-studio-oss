/**
 * Room-list timestamps, formatted the way a chat list reads them: recency for anything
 * recent, a date once it is not.
 *
 * Why this is not `toLocaleString`: a chat list is scanned, not read. "3 minutes ago" tells you
 * whether to look; "2026/09/14 15:04" does not. The cutoffs follow that — anything under a
 * week is relative, older than that collapses to a date.
 *
 * The relative half delegates to the shared formatter rather than spelling out "刚刚" and
 * "分钟前" here. A room list is not a special case of time: it shows the same recency as every
 * other surface, and a second hand-rolled implementation would drift from the UI language the
 * moment the reader switched away from Chinese.
 */
import { translate } from '@/i18n/i18n'
import { formatUiRelativeTime } from '@/i18n/relative-time-format'

const DAY = 24 * 60 * 60_000
const WEEK = 7 * DAY

/** Renders an ISO timestamp as a chat-list recency label. */
export function formatRoomRecency(iso: string, now = Date.now()): string {
  const then = Date.parse(iso)
  if (Number.isNaN(then)) {
    return ''
  }
  if (Math.max(0, now - then) < WEEK) {
    return formatUiRelativeTime(then - now)
  }
  return new Intl.DateTimeFormat(undefined, { month: 'numeric', day: 'numeric' }).format(
    new Date(then)
  )
}

/**
 * Clock time for a message group, e.g. `11:04`.
 *
 * The group owns the time rather than each message, because one uninterrupted run of messages
 * happened at one moment as far as the reader is concerned. A per-message clock would repeat the
 * same minute down the screen and imply the messages were separate events.
 */
export function formatRoomMessageTime(iso: string): string {
  const at = new Date(iso)
  if (Number.isNaN(at.getTime())) {
    return ''
  }
  return new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' }).format(at)
}

/**
 * Label for a timeline date separator, from a `YYYY-MM-DD` local key.
 *
 * Why `now` is a parameter: "today" is a claim about the reader's clock, and a formatter that read
 * the clock itself could not be tested at a day boundary.
 */
export function formatRoomDateSeparator(dateKey: string, now = Date.now()): string {
  const [year, month, day] = dateKey.split('-').map((part) => Number.parseInt(part, 10))
  if (!year || !month || !day) {
    return dateKey
  }
  const at = new Date(year, month - 1, day)
  const today = new Date(now)
  const startOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate())
  const dayDelta = Math.round((startOfToday.getTime() - at.getTime()) / DAY)

  if (dayDelta === 0) {
    return translate('agentStudio.roomV2.dateToday', '今天')
  }
  if (dayDelta === 1) {
    return translate('agentStudio.roomV2.dateYesterday', '昨天')
  }
  return new Intl.DateTimeFormat(undefined, {
    ...(at.getFullYear() === startOfToday.getFullYear() ? {} : { year: 'numeric' }),
    month: 'long',
    day: 'numeric'
  }).format(at)
}
