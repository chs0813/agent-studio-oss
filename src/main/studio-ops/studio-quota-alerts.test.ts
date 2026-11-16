import { expect, it } from 'vitest'
import type { RateLimitState } from '../../shared/rate-limit-types'
import { StudioQuotaAlerts } from './studio-quota-alerts'

const MINUTE = 60_000

function state(
  claude: number | null,
  codex: number | null = null
): Pick<RateLimitState, 'claude' | 'codex' | 'grok' | 'antigravity' | 'gemini'> {
  const provider = (percent: number | null) =>
    percent === null
      ? null
      : {
          provider: 'claude' as const,
          session: {
            usedPercent: percent,
            windowMinutes: 300,
            resetsAt: null,
            resetDescription: null
          },
          weekly: null,
          updatedAt: 0,
          error: null,
          status: 'ok' as const
        }
  return {
    claude: provider(claude),
    codex: provider(codex),
    grok: null,
    antigravity: null,
    gemini: null
  }
}

it('raises a fast burn within ten minutes, once per half hour', () => {
  const alerts = new StudioQuotaAlerts()
  expect(alerts.observe(state(3), 'a', 0)).toEqual([])
  expect(alerts.observe(state(40), 'a', 5 * MINUTE)).toMatchObject([
    { provider: 'claude', kind: 'fast_burn', from: 3, to: 40 }
  ])
  expect(alerts.observe(state(80), 'a', 9 * MINUTE)).toEqual([])
  expect(alerts.list()).toHaveLength(1)
})

it('raises crossing 90% and an account switch, for each system it reads', () => {
  const alerts = new StudioQuotaAlerts()
  alerts.observe(state(85, 70), 'a', 0)
  const raised = alerts.observe(state(91, 92), 'b', 20 * MINUTE)
  expect(raised.map((alert) => [alert.provider, alert.kind])).toEqual([
    ['claude', 'near_limit'],
    ['codex', 'near_limit'],
    ['claude', 'account_switched']
  ])
})

it('ignores slow growth spread over more than ten minutes', () => {
  const alerts = new StudioQuotaAlerts()
  alerts.observe(state(10), 'a', 0)
  alerts.observe(state(25), 'a', 11 * MINUTE)
  expect(alerts.observe(state(40), 'a', 22 * MINUTE)).toEqual([])
})
