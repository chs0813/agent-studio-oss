import { SubscriptionRotationParametersSchema } from '../../shared/studio-subscription-rotation'
import type {
  SubscriptionAccountQuota,
  SubscriptionRotationBoundary,
  SubscriptionRotationDecision
} from '../../shared/studio-subscriptions'
import type { ProviderRateLimits } from '../../shared/rate-limit-types'

export { SubscriptionRotationParametersSchema } from '../../shared/studio-subscription-rotation'
export type {
  SubscriptionAccountQuota,
  SubscriptionRotationBoundary,
  SubscriptionRotationDecision
} from '../../shared/studio-subscriptions'

export function readSubscriptionUsedPercent(
  usage: ProviderRateLimits | null,
  now: number,
  maxAgeMs: number
): number | null {
  if (
    !usage ||
    usage.status !== 'ok' ||
    usage.error ||
    !Number.isFinite(usage.updatedAt) ||
    now - usage.updatedAt > maxAgeMs ||
    usage.updatedAt > now
  ) {
    return null
  }
  const windows = [usage.session, usage.weekly].filter((window) => window != null)
  if (
    !windows.length ||
    windows.some(
      (window) =>
        !Number.isFinite(window.usedPercent) ||
        window.usedPercent < 0 ||
        window.usedPercent > 100 ||
        (window.resetsAt !== null && (!Number.isFinite(window.resetsAt) || window.resetsAt <= now))
    )
  ) {
    return null
  }
  return Math.max(...windows.map((window) => window.usedPercent))
}

/** Pure decision: native account owners retain the only credential/settings write path. */
export function decideSubscriptionRotation(
  pool: readonly SubscriptionAccountQuota[],
  boundary: SubscriptionRotationBoundary,
  parameters: unknown = {},
  now = Date.now()
): SubscriptionRotationDecision {
  const limits = SubscriptionRotationParametersSchema.parse(parameters)
  const nextRetry = pool.flatMap(({ usage }) => {
    const times = [
      usage?.usageMetadata?.retryAtMs,
      usage?.session?.resetsAt,
      usage?.weekly?.resetsAt
    ]
    return times.filter(
      (time): time is number => typeof time === 'number' && Number.isFinite(time) && time > now
    )
  })
  const decision = (
    action: SubscriptionRotationDecision['action'],
    reason: string,
    accountId = boundary.currentAccountId
  ): SubscriptionRotationDecision => ({
    action,
    accountId,
    reason,
    requiresApproval: action === 'handoff_required',
    retryAt: nextRetry.length ? Math.min(...nextRetry) : null
  })
  const quotas = pool.map((account) => ({
    ...account,
    used: readSubscriptionUsedPercent(account.usage, now, limits.quotaSnapshotMaxAgeSeconds * 1000)
  }))
  const current = quotas.find((account) => account.accountId === boundary.currentAccountId)
  if (!current) {
    return decision('wait', 'subscription_identity_unverified')
  }
  if (current.used === null) {
    return decision('wait', 'subscription_usage_unknown')
  }
  if (current.used < limits.rotationUsedPercent) {
    return decision('keep', 'subscription_affinity')
  }
  if (!boundary.atTurnBoundary || boundary.executionState !== 'exited') {
    return decision(
      'wait',
      boundary.executionState === 'unverifiable'
        ? 'subscription_execution_unverifiable'
        : 'subscription_execution_busy'
    )
  }
  const candidate = quotas
    .filter((account) => account.used !== null && account.used < limits.rotationUsedPercent)
    .sort((left, right) => (left.used ?? 100) - (right.used ?? 100))[0]
  if (candidate) {
    return decision('rotate', 'subscription_threshold', candidate.accountId)
  }
  if (quotas.every((account) => account.used !== null && account.used >= 100)) {
    return decision('handoff_required', 'subscription_pool_exhausted')
  }
  return decision(
    'wait',
    quotas.some((account) => account.used === null)
      ? 'subscription_usage_unknown'
      : 'subscription_threshold_no_candidate'
  )
}
