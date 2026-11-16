import { describe, expect, it } from 'vitest'
import type { RateLimitState, ProviderRateLimits } from '../../shared/rate-limit-types'
import type { CodexManagedAccountSummary } from '../../shared/managed-account-types'
import {
  readSubscriptionAccountPool,
  type SubscriptionPoolSources
} from './subscription-account-pool'
import { SubscriptionRotationService } from './subscription-rotation-service'

const now = 1_800_000_000_000
const quota: ProviderRateLimits = {
  provider: 'codex',
  session: { usedPercent: 100, windowMinutes: 300, resetsAt: now + 60_000, resetDescription: null },
  weekly: null,
  updatedAt: now,
  status: 'ok',
  error: null
}
function fixture() {
  let reads = 0
  const registrations: CodexManagedAccountSummary[] = [
    { id: 'a', email: 'not-for-events', createdAt: now, updatedAt: now, lastAuthenticatedAt: now },
    { id: 'b', email: 'not-for-events', createdAt: now, updatedAt: now, lastAuthenticatedAt: now },
    {
      id: 'w',
      email: 'not-for-events',
      createdAt: now,
      updatedAt: now,
      lastAuthenticatedAt: now,
      managedHomeRuntime: 'wsl',
      wslDistro: 'Ubuntu'
    }
  ]
  const state: RateLimitState = {
    claude: null,
    codex: quota,
    gemini: null,
    opencodeGo: null,
    kimi: null,
    antigravity: null,
    minimax: null,
    grok: null,
    minimaxCookieConfigured: false,
    minimaxApiKeyConfigured: false,
    grokAuthConfigured: false,
    claudeTarget: { runtime: 'host', wslDistro: null },
    codexTarget: { runtime: 'host', wslDistro: null },
    inactiveClaudeAccounts: [],
    inactiveCodexAccounts: [
      {
        accountId: 'b',
        rateLimits: {
          ...quota,
          session: {
            usedPercent: 20,
            windowMinutes: 300,
            resetsAt: now + 60_000,
            resetDescription: null
          }
        },
        updatedAt: now,
        isFetching: false
      }
    ]
  }
  const sources: SubscriptionPoolSources = {
    claude: { listAccounts: () => ({ accounts: [], activeAccountId: null }) },
    codex: {
      listAccounts: () => {
        reads++
        return {
          accounts: registrations,
          activeAccountId: 'a',
          activeAccountIdsByRuntime: { host: 'a', wsl: { Ubuntu: 'w' } }
        }
      }
    },
    rateLimits: { getState: () => state }
  }
  return { sources, state, reads: () => reads }
}

describe('native subscription account pool', () => {
  it('reuses one native account snapshot and cached quota, excluding another runtime', () => {
    const f = fixture()
    const pool = readSubscriptionAccountPool(f.sources, 'codex', {
      runtime: 'host',
      wslDistro: null
    })
    expect(pool.selectedAccountId).toBe('a')
    expect(pool.accounts.map((a) => a.accountId)).toEqual(['a', 'b'])
    expect(f.reads()).toBe(1)
    const wsl = readSubscriptionAccountPool(f.sources, 'codex', {
      runtime: 'wsl',
      wslDistro: 'Ubuntu'
    })
    expect(wsl.accounts).toEqual([{ accountId: 'w', usage: null }])
  })
  it('writes only metadata to WP6 and proposes rather than executes a switch', () => {
    const f = fixture()
    const events: unknown[] = []
    const service = new SubscriptionRotationService(
      f.sources,
      {
        append: (event) => {
          events.push(event)
          return null
        }
      },
      () => ({}),
      () => now
    )
    const request = {
      executionHost: 'local' as const,
      decisionId: 'decision-1',
      provider: 'codex' as const,
      target: { runtime: 'host' as const, wslDistro: null },
      currentAccountId: 'a',
      executionState: 'exited' as const,
      atTurnBoundary: true
    }
    expect(service.evaluate(request)).toMatchObject({ action: 'rotate', accountId: 'b' })
    expect(JSON.stringify(events)).not.toContain('not-for-events')
    expect(events).toHaveLength(1)
    expect(service.evaluate({ ...request, executionHost: 'ssh' })).toMatchObject({
      action: 'wait',
      reason: 'subscription_remote_owner_required'
    })
    expect(f.reads()).toBe(1)
  })
})
