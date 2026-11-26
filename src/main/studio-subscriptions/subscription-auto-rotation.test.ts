import { expect, it, vi } from 'vitest'
import type { RateLimitState, ProviderRateLimits } from '../../shared/rate-limit-types'
import type { ClaudeManagedAccountSummary } from '../../shared/managed-account-types'
import type { StudioRuntimeParameters } from '../../shared/studio-runtime-parameters'
import { nativeQuotaIdentity } from '../native-session/native-quota-identity'
import type { SubscriptionPoolSources } from './subscription-account-pool'
import { StudioSubscriptionAutoRotation } from './subscription-auto-rotation'

const now = 1_800_000_000_000
const usage = (usedPercent: number): ProviderRateLimits => ({
  provider: 'claude',
  session: { usedPercent, windowMinutes: 300, resetsAt: now + 60_000, resetDescription: null },
  weekly: null,
  updatedAt: now,
  status: 'ok',
  error: null
})
const account = (id: string): ClaudeManagedAccountSummary => ({
  id,
  email: 'not-for-events',
  authMethod: 'subscription-oauth',
  createdAt: now,
  updatedAt: now,
  lastAuthenticatedAt: now
})

/** Accounts a, b, c in priority order; `used` maps each to its session usage. */
function fixture(options: {
  active: string
  used: Record<string, number>
  held?: boolean | 'login'
  signedOut?: string[]
  busy?: boolean
  parameters?: StudioRuntimeParameters
  unread?: string[]
}) {
  let active = options.active
  const state = (): RateLimitState => ({
    claude: usage(options.used[active] ?? 0),
    codex: null,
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
    inactiveClaudeAccounts: ['a', 'b', 'c']
      .filter((id) => id !== active)
      .map((id) => ({
        accountId: id,
        rateLimits: options.signedOut?.includes(id)
          ? { ...usage(0), status: 'error', error: 'No credentials', loginUnusable: true }
          : options.unread?.includes(id)
            ? null
            : usage(options.used[id] ?? 0),
        updatedAt: now,
        isFetching: false
      })),
    inactiveCodexAccounts: []
  })
  const sources: SubscriptionPoolSources = {
    claude: {
      listAccounts: () => ({
        accounts: [account('a'), account('b'), account('c')],
        activeAccountId: active
      })
    },
    codex: { listAccounts: () => ({ accounts: [], activeAccountId: null }) },
    rateLimits: { getState: state }
  }
  const identity = nativeQuotaIdentity('claude', `account-${options.active}`)!
  const select = vi.fn(async (id: string | null) => {
    active = id ?? 'a'
  })
  const append = vi.fn()
  let clock = now
  const refreshInactiveUsage = vi.fn(async () => {})
  const rotation = new StudioSubscriptionAutoRotation({
    sources,
    select,
    refreshInactiveUsage,
    currentIdentity: async () => identity,
    busy: () => options.busy === true,
    refusedIdentities: () =>
      options.held ? [{ identity, kind: options.held === 'login' ? 'login' : 'quota' }] : [],
    parameters: () => options.parameters,
    events: () => ({ append }),
    now: () => clock
  })
  return {
    rotation,
    select,
    append,
    refreshInactiveUsage,
    advance: (ms: number) => {
      clock += ms
    }
  }
}

it('switches to the next account with headroom once the signed-in one refuses a turn', async () => {
  const f = fixture({ active: 'a', used: { a: 100, b: 95, c: 30 }, held: true })
  expect(await f.rotation.tick()).toBe(true)
  expect(f.select).toHaveBeenCalledWith('c')
  expect(f.select).toHaveBeenCalledOnce()
})

it('switches before a refusal when usage crosses the rotation threshold', async () => {
  const f = fixture({ active: 'a', used: { a: 92, b: 10, c: 0 } })
  expect(await f.rotation.tick()).toBe(true)
  expect(f.select).toHaveBeenCalledWith('b')
})

it('returns to the preferred account once it is below the return threshold', async () => {
  const f = fixture({
    active: 'b',
    used: { a: 60, b: 40, c: 0 },
    parameters: { subscriptionRotation: { returnUsedPercent: 70 } }
  })
  expect(await f.rotation.tick()).toBe(true)
  expect(f.select).toHaveBeenCalledWith('a')
})

it('does not switch back by default, so active sessions keep their cache', async () => {
  const f = fixture({ active: 'b', used: { a: 10, b: 40, c: 0 } })
  expect(await f.rotation.tick()).toBe(false)
  expect(f.select).not.toHaveBeenCalled()
})

it('stays put while the signed-in account has headroom and nothing earlier recovered', async () => {
  const f = fixture({ active: 'b', used: { a: 80, b: 40, c: 0 } })
  expect(await f.rotation.tick()).toBe(false)
  expect(f.select).not.toHaveBeenCalled()
})

it('only proposes the switch in manual mode, once per situation', async () => {
  const f = fixture({
    active: 'a',
    used: { a: 95, b: 10, c: 0 },
    parameters: { subscriptionRotation: { rotationMode: 'manual' } }
  })
  expect(await f.rotation.tick()).toBe(false)
  expect(await f.rotation.tick()).toBe(false)
  expect(f.select).not.toHaveBeenCalled()
  expect(f.append).toHaveBeenCalledOnce()
  expect(f.append.mock.calls[0]?.[0]).toMatchObject({
    state: 'suggest',
    reason: 'subscription_threshold'
  })
})

it('does nothing at all when switching is off, so another tool owns the accounts', async () => {
  const f = fixture({
    active: 'a',
    used: { a: 100, b: 10, c: 0 },
    parameters: { subscriptionRotation: { rotationMode: 'off' } }
  })
  expect(await f.rotation.tick()).toBe(false)
  expect(f.select).not.toHaveBeenCalled()
  expect(f.append).not.toHaveBeenCalled()
})

it('waits for running Claude turns to finish before switching', async () => {
  const f = fixture({ active: 'a', used: { a: 95, b: 10, c: 0 }, busy: true })
  expect(await f.rotation.tick()).toBe(false)
  expect(f.select).not.toHaveBeenCalled()
  expect(f.append.mock.calls[0]?.[0]).toMatchObject({ reason: 'subscription_execution_busy' })
})

it('keeps the other accounts refreshed on a slow cadence while nothing needs a switch', async () => {
  const f = fixture({ active: 'a', used: { a: 10, b: 10, c: 10 } })
  await f.rotation.tick()
  expect(f.refreshInactiveUsage).toHaveBeenCalledTimes(1)
  f.advance(14 * 60 * 1000)
  await f.rotation.tick()
  expect(f.refreshInactiveUsage).toHaveBeenCalledTimes(1)
  f.advance(60 * 1000)
  await f.rotation.tick()
  expect(f.refreshInactiveUsage).toHaveBeenCalledTimes(2)
  expect(f.select).not.toHaveBeenCalled()
})

it('says the others could not be read, not that none qualifies', async () => {
  const f = fixture({ active: 'a', used: { a: 95, b: 10, c: 10 }, unread: ['b', 'c'] })
  expect(await f.rotation.tick()).toBe(false)
  expect(f.append).toHaveBeenCalledWith(
    expect.objectContaining({ state: 'wait', reason: 'subscription_candidates_unreadable' })
  )
})

it('still says no candidate when the others were read and are full', async () => {
  const f = fixture({ active: 'a', used: { a: 95, b: 95, c: 95 } })
  expect(await f.rotation.tick()).toBe(false)
  expect(f.append).toHaveBeenCalledWith(
    expect.objectContaining({ state: 'wait', reason: 'subscription_threshold_no_candidate' })
  )
})

it('records a wait reason without switching when every account refused or has no headroom', async () => {
  const f = fixture({ active: 'a', used: { a: 100, b: 100, c: 100 }, held: true })
  expect(await f.rotation.tick()).toBe(false)
  expect(f.select).not.toHaveBeenCalled()
  expect(f.append).toHaveBeenCalledWith(
    expect.objectContaining({ state: 'wait', reason: 'subscription_threshold_no_candidate' })
  )
})

// Why: 11-18 11:31 a quota refusal rotated every Claude session onto an account whose stored
// sign-in had expired and could not be renewed; all of them then failed to authenticate.
it('never signs in an account whose stored login cannot renew, even as a last resort', async () => {
  const f = fixture({ active: 'a', used: { a: 100 }, held: true, signedOut: ['b', 'c'] })
  expect(await f.rotation.tick()).toBe(false)
  expect(f.select).not.toHaveBeenCalled()
  expect(f.append).toHaveBeenCalledWith(
    expect.objectContaining({ state: 'wait', reason: 'subscription_candidates_signed_out' })
  )
})

it('skips a signed-out account and takes the next one that can sign in', async () => {
  const f = fixture({ active: 'a', used: { a: 100, c: 20 }, held: true, signedOut: ['b'] })
  expect(await f.rotation.tick()).toBe(true)
  expect(f.select).toHaveBeenCalledWith('c')
})

it('moves off an account the provider refused for an expired sign-in', async () => {
  const f = fixture({ active: 'a', used: { a: 10, b: 20, c: 30 }, held: 'login' })
  expect(await f.rotation.tick()).toBe(true)
  expect(f.select).toHaveBeenCalledWith('b')
  expect(f.append).toHaveBeenCalledWith(
    expect.objectContaining({ state: 'rotate', reason: 'subscription_login_refused' })
  )
})
