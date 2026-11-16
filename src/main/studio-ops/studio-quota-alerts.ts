import type { RateLimitState } from '../../shared/rate-limit-types'
import type { StudioQuotaAlert } from '../../shared/studio-usage-controls'
import { rateLimitSessionPercent } from '../collaboration-kernel/studio-agent-wake-reserve'

/**
 * Quota alerts that used to come from a sampling script outside Studio
 * (claude-workspace/scripts/claude-quota-sample.mjs, retired 2026-11-08): a fast rise of a
 * five-hour window, a window that is nearly spent, and an account switch. Studio's own
 * rate-limit state is observed on every change, so nothing polls.
 */
export const QUOTA_JUMP_POINTS = 25
export const QUOTA_JUMP_WINDOW_MS = 10 * 60_000
export const QUOTA_HIGH_PERCENT = 90
const REPEAT_MS = 30 * 60_000
const KEEP = 20
const PROVIDERS = ['claude', 'codex', 'grok', 'antigravity', 'gemini'] as const

export class StudioQuotaAlerts {
  private readonly readings = new Map<string, { at: number; percent: number }[]>()
  private readonly lastRaised = new Map<string, number>()
  private lastAccount: string | null = null
  private readonly recent: StudioQuotaAlert[] = []

  /** Returns the alerts this change raises; they are also kept for the usage page. */
  observe(
    state: Pick<RateLimitState, (typeof PROVIDERS)[number]>,
    activeClaudeAccount: string | null,
    now: number
  ): StudioQuotaAlert[] {
    const raised: StudioQuotaAlert[] = []
    const raise = (alert: StudioQuotaAlert) => {
      const key = `${alert.kind}:${alert.provider}`
      if (now - (this.lastRaised.get(key) ?? -Infinity) < REPEAT_MS) {
        return
      }
      this.lastRaised.set(key, now)
      raised.push(alert)
    }
    for (const provider of PROVIDERS) {
      const percent = rateLimitSessionPercent(state, provider)
      if (percent === null) {
        continue
      }
      const history = (this.readings.get(provider) ?? []).filter(
        (reading) => now - reading.at <= QUOTA_JUMP_WINDOW_MS
      )
      const lowest = history.reduce((min, reading) => Math.min(min, reading.percent), percent)
      const previous = history.at(-1)?.percent
      if (percent - lowest >= QUOTA_JUMP_POINTS) {
        raise({ at: now, provider, kind: 'fast_burn', from: lowest, to: percent })
      } else if (percent >= QUOTA_HIGH_PERCENT && (previous ?? 0) < QUOTA_HIGH_PERCENT) {
        raise({ at: now, provider, kind: 'near_limit', from: previous ?? null, to: percent })
      }
      history.push({ at: now, percent })
      this.readings.set(provider, history)
    }
    if (activeClaudeAccount && this.lastAccount && activeClaudeAccount !== this.lastAccount) {
      raise({ at: now, provider: 'claude', kind: 'account_switched', from: null, to: null })
    }
    this.lastAccount = activeClaudeAccount ?? this.lastAccount
    this.recent.unshift(...raised)
    this.recent.splice(KEEP)
    return raised
  }

  list(): StudioQuotaAlert[] {
    return [...this.recent]
  }
}
