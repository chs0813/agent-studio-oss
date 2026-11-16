import { SubscriptionRotationParametersSchema } from './subscription-rotation'
import { describe, expect, it } from 'vitest'
import type { ProviderRateLimits } from '../../shared/rate-limit-types'
import { decideSubscriptionRotation } from './subscription-rotation'

const now = 1_800_000_000_000
const usage = (session: number, weekly = 10): ProviderRateLimits => ({
  provider: 'codex',
  session: {
    usedPercent: session,
    windowMinutes: 300,
    resetsAt: now + 100_000,
    resetDescription: null
  },
  weekly: {
    usedPercent: weekly,
    windowMinutes: 10080,
    resetsAt: now + 200_000,
    resetDescription: null
  },
  updatedAt: now,
  status: 'ok',
  error: null
})
const account = (id: string | null, value: ProviderRateLimits | null) => ({
  accountId: id,
  usage: value
})
const request = { currentAccountId: 'a', executionState: 'exited' as const, atTurnBoundary: true }

describe('subscription rotation decisions', () => {
  it('retains conversation affinity while both windows remain below threshold', () => {
    expect(
      decideSubscriptionRotation(
        [account('a', usage(40)), account('b', usage(1))],
        request,
        {},
        now
      )
    ).toMatchObject({ action: 'keep', accountId: 'a' })
  })
  it.each([
    [95, 10],
    [10, 95]
  ])('rotates on either short or weekly threshold (%s/%s)', (short, weekly) => {
    expect(
      decideSubscriptionRotation(
        [account('a', usage(short, weekly)), account('b', usage(20))],
        request,
        {},
        now
      )
    ).toMatchObject({ action: 'rotate', accountId: 'b' })
  })
  it('honors adjustable thresholds and never calls a query failure exhaustion', () => {
    expect(
      decideSubscriptionRotation(
        [account('a', usage(80)), account('b', usage(20))],
        request,
        { rotationUsedPercent: 70 },
        now
      ).action
    ).toBe('rotate')
    const failed = {
      ...usage(100),
      status: 'error' as const,
      usageMetadata: { failureKind: 'network' as const }
    }
    expect(
      decideSubscriptionRotation([account('a', failed), account('b', usage(0))], request, {}, now)
    ).toMatchObject({ action: 'wait', reason: 'subscription_usage_unknown' })
  })
  it.each(['live', 'unverifiable'] as const)(
    'blocks switching while execution is %s',
    (executionState) => {
      expect(
        decideSubscriptionRotation(
          [account('a', usage(100)), account('b', usage(0))],
          { ...request, executionState },
          {},
          now
        ).action
      ).toBe('wait')
    }
  )
  it('waits outside a safe turn boundary and for stale/reset/unknown snapshots', () => {
    const pool = [account('a', usage(100)), account('b', usage(0))]
    expect(
      decideSubscriptionRotation(pool, { ...request, atTurnBoundary: false }, {}, now).action
    ).toBe('wait')
    expect(decideSubscriptionRotation(pool, request, {}, now + 300_001).action).toBe('wait')
    expect(
      decideSubscriptionRotation([account('a', usage(100)), account('b', null)], request, {}, now)
        .action
    ).toBe('wait')
  })
  it('requests an approved handoff only when every account is proved exhausted', () => {
    expect(
      decideSubscriptionRotation(
        [account('a', usage(100)), account('b', usage(100))],
        request,
        {},
        now
      )
    ).toMatchObject({ action: 'handoff_required', requiresApproval: true })
    expect(
      decideSubscriptionRotation(
        [account('a', usage(95)), account('b', usage(95))],
        request,
        {},
        now
      ).action
    ).toBe('wait')
  })
  it('does not infer an absent conversation account from a mutable selected account', () => {
    expect(decideSubscriptionRotation([account('b', usage(0))], request, {}, now).reason).toBe(
      'subscription_identity_unverified'
    )
  })
})

it('uses the canonical nested rotation rules without a second parameter store', () => {
  expect(SubscriptionRotationParametersSchema.parse({ rotationUsedPercent: 85 })).toEqual({
    rotationUsedPercent: 85,
    quotaSnapshotMaxAgeSeconds: 300,
    rotationMode: 'automatic',
    returnUsedPercent: 0
  })
})
