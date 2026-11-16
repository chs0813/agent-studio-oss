import type { ClaudeAccountService } from '../claude-accounts/service'
import type { CodexAccountService } from '../codex-accounts/service'
import type { RateLimitService } from '../rate-limits/service'
import {
  getSelectedClaudeAccountIdForTarget,
  normalizeClaudeAccountSelectionTarget
} from '../claude-accounts/runtime-selection'
import {
  getSelectedCodexAccountIdForTarget,
  normalizeCodexAccountSelectionTarget
} from '../codex-accounts/runtime-selection'
import type { RateLimitRuntimeTarget } from '../../shared/rate-limit-types'
import type { SubscriptionAccountQuota } from './subscription-rotation'

export type SubscriptionPoolSources = {
  claude: Pick<ClaudeAccountService, 'listAccounts'>
  codex: Pick<CodexAccountService, 'listAccounts'>
  rateLimits: Pick<RateLimitService, 'getState'>
}
export type SubscriptionProvider = 'claude' | 'codex'

/** Derive the pool from native owners and their existing refreshed caches; never refetch here. */
export function readSubscriptionAccountPool(
  sources: SubscriptionPoolSources,
  provider: SubscriptionProvider,
  target: RateLimitRuntimeTarget
): { accounts: SubscriptionAccountQuota[]; selectedAccountId: string | null } {
  const limits = sources.rateLimits.getState()
  const normalized =
    provider === 'claude'
      ? normalizeClaudeAccountSelectionTarget(target)
      : normalizeCodexAccountSelectionTarget(target)
  let selectedAccountId: string | null
  let registrations: { accountId: string; target: RateLimitRuntimeTarget }[]
  let knownDefault = false
  if (provider === 'claude') {
    const state = sources.claude.listAccounts()
    selectedAccountId = getSelectedClaudeAccountIdForTarget(
      {
        activeClaudeManagedAccountId: state.activeAccountId,
        activeClaudeManagedAccountIdsByRuntime: state.activeAccountIdsByRuntime
      },
      normalized
    )
    registrations = state.accounts.map((account) => ({
      accountId: account.id,
      target: normalizeClaudeAccountSelectionTarget({
        runtime: account.managedAuthRuntime,
        wslDistro: account.wslDistro
      })
    }))
  } else {
    const state = sources.codex.listAccounts()
    selectedAccountId = getSelectedCodexAccountIdForTarget(
      {
        activeCodexManagedAccountId: state.activeAccountId,
        activeCodexManagedAccountIdsByRuntime: state.activeAccountIdsByRuntime
      },
      normalized
    )
    registrations = state.accounts.map((account) => ({
      accountId: account.id,
      target: normalizeCodexAccountSelectionTarget({
        runtime: account.managedHomeRuntime,
        wslDistro: account.wslDistro
      })
    }))
    knownDefault =
      normalized.runtime === 'host' &&
      state.systemDefault?.hasAuth === true &&
      state.systemDefault.authKind === 'oauth'
  }
  const sameTarget = (left: RateLimitRuntimeTarget, right: RateLimitRuntimeTarget): boolean =>
    left.runtime === right.runtime &&
    (left.runtime === 'host' || left.wslDistro === right.wslDistro)
  const inactive =
    provider === 'claude' ? limits.inactiveClaudeAccounts : limits.inactiveCodexAccounts
  const activeTarget = provider === 'claude' ? limits.claudeTarget : limits.codexTarget
  const activeUsage = provider === 'claude' ? limits.claude : limits.codex
  const accounts: SubscriptionAccountQuota[] = registrations
    .filter((item) => sameTarget(item.target, normalized))
    .map((item) => ({
      accountId: item.accountId,
      usage:
        item.accountId === selectedAccountId && sameTarget(activeTarget, normalized)
          ? activeUsage
          : (inactive.find((entry) => entry.accountId === item.accountId)?.rateLimits ?? null)
    }))
  if (selectedAccountId === null || knownDefault) {
    accounts.push({
      accountId: null,
      usage: selectedAccountId === null && sameTarget(activeTarget, normalized) ? activeUsage : null
    })
  }
  return { accounts, selectedAccountId }
}
