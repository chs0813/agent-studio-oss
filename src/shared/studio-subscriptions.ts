import { SubscriptionRotationParametersSchema } from './studio-subscription-rotation'
import { StudioRuntimeParameterValuesSchema } from './studio-runtime-parameters'
import { z } from 'zod'
import type { ProviderRateLimits, RateLimitRuntimeTarget } from './rate-limit-types'
import type { NativeSessionExecutionState } from './native-session-adapter-types'
import type { StudioRuntimeEvent } from './studio-runtime-events'
export type SubscriptionAccountQuota = {
  accountId: string | null
  usage: ProviderRateLimits | null
}
export type SubscriptionRotationBoundary = {
  currentAccountId: string | null
  executionState: NativeSessionExecutionState
  atTurnBoundary: boolean
}
export type SubscriptionRotationDecision = {
  action: 'keep' | 'rotate' | 'wait' | 'handoff_required'
  accountId: string | null
  reason: string
  requiresApproval: boolean
  retryAt: number | null
}
export const studioSubscriptionTargetSchema = z
  .object({ runtime: z.enum(['host', 'wsl']), wslDistro: z.string().nullable() })
  .strict()
  .refine(
    (value) => value.runtime !== 'wsl' || Boolean(value.wslDistro?.trim()),
    'A WSL distribution is required'
  )
export { SubscriptionRotationParametersSchema } from './studio-subscription-rotation'
export const studioSubscriptionRulesSchema = SubscriptionRotationParametersSchema.extend({
  quotaProbeSeconds: StudioRuntimeParameterValuesSchema.shape.quotaProbeSeconds.unwrap()
})
export type StudioSubscriptionRules = z.infer<typeof studioSubscriptionRulesSchema>
export type StudioSubscriptionSnapshot = {
  observedAt: string
  target: RateLimitRuntimeTarget
  targets: RateLimitRuntimeTarget[]
  providers: {
    provider: 'claude' | 'codex'
    accounts: (SubscriptionAccountQuota & { usedPercent: number | null; displayLabel?: string })[]
    selectedAccountId: string | null
  }[]
  rules: StudioSubscriptionRules
  decisions: StudioRuntimeEvent[]
  decisionsAvailable: boolean
}
export type StudioSubscriptionsApi = {
  read: (target: RateLimitRuntimeTarget) => Promise<StudioSubscriptionSnapshot>
}

export function studioSubscriptionTargetKey(target: RateLimitRuntimeTarget): string {
  return target.runtime === 'host' ? 'host' : `wsl:${target.wslDistro ?? ''}`
}
