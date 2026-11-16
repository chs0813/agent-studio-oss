import { translate } from '@/i18n/i18n'

export function formatRateLimitDurationLabel(ms: number): string {
  if (ms <= 0) {
    return translate('auto.lib.windowLabelFormatter.now', 'now')
  }
  const totalMinutes = Math.floor(ms / 60_000)
  if (totalMinutes < 60) {
    return translate('auto.lib.windowLabelFormatter.minutes', '{{value0}}m', {
      value0: totalMinutes
    })
  }
  const hours = Math.floor(totalMinutes / 60)
  const minutes = totalMinutes % 60
  if (hours >= 24) {
    const days = Math.floor(hours / 24)
    const remainingHours = hours % 24
    return remainingHours > 0
      ? translate('auto.lib.windowLabelFormatter.daysHours', '{{value0}}d {{value1}}h', {
          value0: days,
          value1: remainingHours
        })
      : translate('auto.lib.windowLabelFormatter.days', '{{value0}}d', { value0: days })
  }
  return minutes > 0
    ? translate('auto.lib.windowLabelFormatter.hoursMinutes', '{{value0}}h {{value1}}m', {
        value0: hours,
        value1: minutes
      })
    : translate('auto.lib.windowLabelFormatter.hours', '{{value0}}h', { value0: hours })
}

export function formatRateLimitResetCountdown(ms: number): string {
  const duration = formatRateLimitDurationLabel(ms)
  return ms <= 0
    ? translate('auto.lib.windowLabelFormatter.resetsNow', 'Resets now')
    : translate('auto.lib.windowLabelFormatter.resetsIn', 'Resets in {{value0}}', {
        value0: duration
      })
}

/**
 * Returns a short human-readable label for a usage window duration.
 *
 * Why: 10080 minutes (7 days) is hard-coded as "wk" for backward
 * compatibility with the original StatusBar implementation.
 */
export function formatWindowLabel(windowMinutes: number): string {
  if (windowMinutes === 10080) {
    return translate('auto.lib.windowLabelFormatter.week', 'wk')
  }
  if (windowMinutes === 300) {
    return translate('auto.lib.windowLabelFormatter.fiveHours', '5h')
  }
  if (windowMinutes === 60) {
    return translate('auto.lib.windowLabelFormatter.oneHour', '1h')
  }
  if (windowMinutes < 60) {
    return translate('auto.lib.windowLabelFormatter.minutes', '{{value0}}m', {
      value0: windowMinutes
    })
  }
  if (windowMinutes % (60 * 24 * 7) === 0) {
    return translate('auto.lib.windowLabelFormatter.weeks', '{{value0}}wk', {
      value0: windowMinutes / (60 * 24 * 7)
    })
  }
  if (windowMinutes % (60 * 24) === 0) {
    return translate('auto.lib.windowLabelFormatter.days', '{{value0}}d', {
      value0: windowMinutes / (60 * 24)
    })
  }
  if (windowMinutes % 60 === 0) {
    return translate('auto.lib.windowLabelFormatter.hours', '{{value0}}h', {
      value0: windowMinutes / 60
    })
  }
  return translate('auto.lib.windowLabelFormatter.minutes', '{{value0}}m', {
    value0: windowMinutes
  })
}

/**
 * Status-bar chip label for a rate-limit window.
 *
 * Why: the popup already shows remaining time via formatResetCountdown
 * ("Resets in 2h 33m"). The chip used fixed windowMinutes labels ("5h"),
 * so the same Codex session looked out of sync (#8378). Prefer remaining
 * duration when resetsAt is known; fall back to the fixed window size only
 * when no reset timestamp is available.
 */
export function formatRateLimitWindowChipLabel(
  window: { windowMinutes: number; resetsAt: number | null },
  now: number = Date.now()
): string {
  if (window.resetsAt != null) {
    return formatRateLimitDurationLabel(window.resetsAt - now)
  }
  return formatWindowLabel(window.windowMinutes)
}
