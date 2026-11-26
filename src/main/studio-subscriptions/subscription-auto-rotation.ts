import type { NativeQuotaIdentity } from '../../shared/native-session-adapter-types'
import type { NativeProviderRefusal } from '../native-session/native-quota-refusals'
import {
  resolveStudioRuntimeParameters,
  type StudioRuntimeParameters
} from '../../shared/studio-runtime-parameters'
import type { StudioRuntimeEventStore } from '../studio-ops/studio-runtime-event-store'
import { sameNativeQuotaIdentity } from '../native-session/native-quota-identity'
import {
  readSubscriptionAccountPool,
  type SubscriptionPoolSources
} from './subscription-account-pool'
import { readSubscriptionUsedPercent } from './subscription-rotation'

/** How long an account that refused a turn is skipped when its own reset time is unknown. */
const EXHAUSTED_FALLBACK_MS = 5 * 60 * 60 * 1000
/** How long an account whose sign-in the provider refused is skipped; a re-login clears it sooner. */
const LOGIN_REFUSED_HOLD_MS = 60 * 60 * 1000
const SYSTEM_DEFAULT = '\u0000system-default'
/** Keeps the other accounts' logins renewed and their readings known before they are needed. */
const INACTIVE_KEEPALIVE_MS = 15 * 60 * 1000

type Dependencies = {
  sources: SubscriptionPoolSources
  /** The only write path: the native Claude account owner switches the signed-in account. */
  select: (accountId: string | null) => Promise<unknown>
  /** Refreshes usage of the accounts not signed in (debounced by the rate-limit owner). */
  refreshInactiveUsage?: () => Promise<void>
  /** The account Claude turns run on now. */
  currentIdentity: () => Promise<NativeQuotaIdentity | null>
  /** Whether Claude turns are running; the signed-in account is switched only when idle. */
  busy?: () => boolean
  /** Accounts the provider recently refused a turn for, for quota or an expired sign-in. */
  refusedIdentities: () => NativeProviderRefusal[]
  parameters: () => StudioRuntimeParameters | undefined
  events: () => Pick<StudioRuntimeEventStore, 'append'> | null
  now?: () => number
}

type Reason =
  | 'subscription_quota_refused'
  | 'subscription_login_refused'
  | 'subscription_threshold'
  | 'subscription_preferred_return'

/**
 * Keeps Claude on a subscription with headroom, in the registered account order (first is
 * preferred). It switches when the signed-in account refused a turn for quota or crossed the
 * rotation threshold, and returns to an earlier account once that one is below the return
 * threshold. In manual mode it only records the proposal; the operator switches in 账号管理.
 * An account that refused is skipped until its reset time.
 */
export class StudioSubscriptionAutoRotation {
  private readonly exhaustedUntil = new Map<string, number>()
  private running: Promise<boolean> | null = null
  private lastNotice: string | null = null
  private lastInactiveRefreshAt = Number.NEGATIVE_INFINITY

  constructor(private readonly deps: Dependencies) {}

  tick(): Promise<boolean> {
    this.running ??= this.run().finally(() => {
      this.running = null
    })
    return this.running
  }

  private pool() {
    return readSubscriptionAccountPool(this.deps.sources, 'claude', {
      runtime: 'host',
      wslDistro: null
    })
  }

  private async run(): Promise<boolean> {
    const settings = resolveStudioRuntimeParameters(this.deps.parameters()).subscriptionRotation
    // Why first: even reading inactive usage refreshes their tokens, which breaks another owner.
    if (settings.rotationMode === 'off' || this.pool().accounts.length < 2) {
      return false
    }
    const now = this.deps.now?.() ?? Date.now()
    const current = await this.deps.currentIdentity()
    const refusal = current
      ? this.deps
          .refusedIdentities()
          .filter((held) => sameNativeQuotaIdentity(held.identity, current))
      : []
    const refused = refusal.length > 0
    const loginRefused = refusal.some((held) => held.kind === 'login')
    const used = (pool: ReturnType<typeof this.pool>) =>
      pool.accounts.map((account) => ({
        account,
        key: account.accountId ?? SYSTEM_DEFAULT,
        used: readSubscriptionUsedPercent(
          account.usage,
          now,
          settings.quotaSnapshotMaxAgeSeconds * 1000
        )
      }))
    let pool = this.pool()
    let ranked = used(pool)
    const active = ranked.find((entry) => entry.account.accountId === pool.selectedAccountId)
    if (loginRefused && active) {
      this.exhaustedUntil.set(active.key, now + LOGIN_REFUSED_HOLD_MS)
    } else if (refused && active) {
      const resets = [
        active.account.usage?.session?.resetsAt,
        active.account.usage?.weekly?.resetsAt
      ].filter((time): time is number => typeof time === 'number' && time > now)
      this.exhaustedUntil.set(
        active.key,
        resets.length ? Math.min(...resets) : now + EXHAUSTED_FALLBACK_MS
      )
    }
    const overThreshold = active?.used != null && active.used >= settings.rotationUsedPercent
    const activeIndex = active ? ranked.indexOf(active) : ranked.length
    const mayReturn = settings.returnUsedPercent > 0 && activeIndex > 0
    const refreshInactive = async (): Promise<void> => {
      this.lastInactiveRefreshAt = now
      await this.deps.refreshInactiveUsage?.().catch(() => undefined)
    }
    if (!refused && !overThreshold && !mayReturn) {
      if (now - this.lastInactiveRefreshAt >= INACTIVE_KEEPALIVE_MS) {
        await refreshInactive()
      }
      return false
    }
    // Fresh readings for the accounts not signed in before any switch is decided.
    await refreshInactive()
    pool = this.pool()
    ranked = used(pool)
    // Why: an account whose stored sign-in cannot renew logs every session out the moment it is
    // signed in ("OAuth session expired and could not be refreshed"); it is never a candidate.
    const available = (entry: (typeof ranked)[number]) =>
      entry.account.accountId !== pool.selectedAccountId &&
      entry.account.usage?.loginUnusable !== true &&
      (this.exhaustedUntil.get(entry.key) ?? 0) <= now
    let target: (typeof ranked)[number] | undefined
    let reason: Reason
    if (refused || overThreshold) {
      reason = loginRefused
        ? 'subscription_login_refused'
        : refused
          ? 'subscription_quota_refused'
          : 'subscription_threshold'
      // Priority order, known headroom first; an account without a fresh reading is a last resort.
      target =
        ranked.find(
          (entry) =>
            available(entry) && entry.used !== null && entry.used < settings.rotationUsedPercent
        ) ?? (refused ? ranked.find((entry) => available(entry) && entry.used === null) : undefined)
    } else {
      reason = 'subscription_preferred_return'
      target = ranked
        .slice(0, activeIndex)
        .find(
          (entry) =>
            available(entry) && entry.used !== null && entry.used < settings.returnUsedPercent
        )
    }
    if (!target) {
      if (reason !== 'subscription_preferred_return') {
        // Why: "none has headroom" and "could not read them" need opposite fixes from the operator.
        const unread = ranked.some((entry) => available(entry) && entry.used === null)
        const signedOut = ranked.some(
          (entry) =>
            entry.account.accountId !== pool.selectedAccountId &&
            entry.account.usage?.loginUnusable === true
        )
        this.notice(
          'wait',
          unread
            ? 'subscription_candidates_unreadable'
            : signedOut
              ? 'subscription_candidates_signed_out'
              : 'subscription_threshold_no_candidate',
          now
        )
      }
      return false
    }
    // Like a turn boundary: running turns keep the account they started on.
    if (this.deps.busy?.()) {
      this.notice(`busy:${target.key}`, 'subscription_execution_busy', now)
      return false
    }
    if (settings.rotationMode === 'manual') {
      this.notice(`suggest:${target.key}`, reason, now, 'suggest')
      return false
    }
    await this.deps.select(target.account.accountId)
    this.lastNotice = null
    this.record('rotate', reason, now)
    return true
  }

  /** One notice per unchanged situation, not one per probe. */
  private notice(key: string, reason: string, now: number, state = 'wait'): void {
    if (this.lastNotice === `${key}:${reason}`) {
      return
    }
    this.lastNotice = `${key}:${reason}`
    this.record(state, reason, now)
  }

  private record(state: string, reason: string, now: number): void {
    try {
      this.deps.events()?.append({
        kind: 'quota',
        objectId: 'studio:subscription-auto-rotation',
        state,
        reason,
        level: state === 'wait' ? 'warn' : 'info',
        at: new Date(now).toISOString()
      })
    } catch {
      // A diagnostics write must not undo or block the account switch.
    }
  }
}
