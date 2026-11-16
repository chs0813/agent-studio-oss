import {
  heldRoles,
  communicationWithinReportingScope,
  resolveApprovalSuperior,
  resolveApprovalChief,
  type ApprovalReportingContext as Context
} from './studio-approval-reporting-line'
export { resolveApprovalSuperior } from './studio-approval-reporting-line'
import {
  StudioApprovalAmountSchema,
  isStudioRuntimeApprovalKind,
  isOperatorOnlyApprovalKind,
  type StudioApprovalKind,
  type StudioApprovalMode,
  type StudioApprovalPolicy,
  type StudioApprovalRoute,
  type StudioApprovalRule
} from '../../shared/studio-approval-policy'

type RouteInput = Context & {
  kind: StudioApprovalKind
  at: string
  policy?: StudioApprovalPolicy
  legacy: { mode: StudioApprovalMode; approverId?: string | null }
  amount?: { currency: string; minor: number }
  usage?: { hour: number; day: number }
  operatorOnly?: boolean
  /** Supplied only by the recovery owner after proving later activity. */
  recoverySuperseded?: boolean
  communicationParticipants?: readonly string[]
  nativeProxyEnabled?: boolean
  /** Who decides a superior route whose requester has no reachable superior (e.g. the 总管). */
  fallbackApproverId?: string | null
}

const priority: Record<StudioApprovalMode, number> = {
  forbidden: 4,
  operator: 3,
  superior: 2,
  auto: 1
}

function evaluate(rule: StudioApprovalRule, input: RouteInput) {
  let mode = rule.mode
  const conditionsHit: string[] = []
  if (
    rule.amountTiers?.length &&
    (!input.amount || !rule.amountTiers.some((tier) => tier.currency === input.amount?.currency))
  ) {
    mode = mode === 'forbidden' ? 'forbidden' : 'operator'
    conditionsHit.push('amount_unverifiable')
  }
  if (input.amount) {
    const amount = StudioApprovalAmountSchema.parse(input.amount)
    const tier = rule.amountTiers
      ?.filter((entry) => entry.currency === amount.currency && amount.minor <= entry.maxMinor)
      .sort((left, right) => left.maxMinor - right.maxMinor)[0]
    if (tier) {
      mode = mode === 'forbidden' ? 'forbidden' : tier.mode
      conditionsHit.push(`amount:${tier.currency}:${tier.maxMinor}`)
    } else if (rule.amountTiers?.some((entry) => entry.currency === amount.currency)) {
      mode = mode === 'forbidden' ? 'forbidden' : 'operator'
      conditionsHit.push('amount_above_tiers')
    }
  }
  if (mode === 'auto' && rule.rateLimit) {
    const { usage } = input
    if (
      !usage ||
      ![usage.hour, usage.day].every((count) => Number.isSafeInteger(count) && count >= 0)
    ) {
      mode = 'operator'
      conditionsHit.push('usage_unverifiable')
    } else if (
      (rule.rateLimit.hour !== undefined && usage.hour >= rule.rateLimit.hour) ||
      (rule.rateLimit.day !== undefined && usage.day >= rule.rateLimit.day)
    ) {
      mode = rule.rateLimit.overflow
      conditionsHit.push('rate_limit')
    }
  }
  return { mode, conditionsHit, rule: structuredClone(rule) }
}

/** Original owners supply legacy routes, amounts and usage; no model text becomes authority. */
export function resolveApprovalRoute(input: RouteInput): StudioApprovalRoute {
  if (isStudioRuntimeApprovalKind(input.kind)) {
    throw new Error('studio_approval_runtime_parameters_owner_required')
  }
  const time = Date.parse(input.at)
  if (!Number.isFinite(time)) {
    throw new Error('studio_approval_invalid_time')
  }
  if (input.amount) {
    StudioApprovalAmountSchema.parse(input.amount)
  }
  const global = input.policy?.global[input.kind]
  const overrides = heldRoles(input).flatMap((id) => input.policy?.byRole?.[id]?.[input.kind] ?? [])
  const configured =
    input.kind === 'claude_ai_connectors'
      ? [{ mode: 'superior' as const, approver: 'superior' as const }]
      : overrides.length
        ? overrides
        : global
          ? [global]
          : []
  const selected = configured
    .map((rule) => evaluate(rule, input))
    .sort((left, right) => priority[right.mode] - priority[left.mode])[0]
  let mode = selected?.mode ?? input.legacy.mode
  let approverId =
    mode === 'superior'
      ? selected
        ? selected.rule.approver === 'chief'
          ? resolveApprovalChief(input)
          : resolveApprovalSuperior(input)
        : (input.legacy.approverId ?? resolveApprovalSuperior(input))
      : null
  const conditionsHit = selected?.conditionsHit ?? []
  if (
    mode === 'auto' &&
    (input.kind === 'conversation' ||
      input.kind === 'mention_grant' ||
      input.communicationParticipants) &&
    !communicationWithinReportingScope(input, input.communicationParticipants ?? [])
  ) {
    mode = 'superior'
    approverId = resolveApprovalSuperior(input)
    conditionsHit.push('cross_department_communication')
  }
  if (
    (input.kind === 'unknown_result' || input.kind === 'human_required') &&
    mode === 'auto' &&
    !input.recoverySuperseded
  ) {
    mode = 'superior'
    approverId = resolveApprovalSuperior(input)
    conditionsHit.push('recovery_evidence_required')
  }
  if (
    ((input.operatorOnly || isOperatorOnlyApprovalKind(input.kind)) && mode !== 'forbidden') ||
    (input.kind === 'native_tool' && !input.nativeProxyEnabled && mode !== 'forbidden')
  ) {
    mode = 'operator'
    approverId = null
    conditionsHit.push('operator_required')
  }
  if (
    mode === 'superior' &&
    !approverId &&
    input.fallbackApproverId &&
    input.fallbackApproverId !== input.requesterId
  ) {
    approverId = input.fallbackApproverId
    conditionsHit.push('superior_fallback')
  }
  if (mode === 'superior' && (!approverId || approverId === input.requesterId)) {
    mode = 'operator'
    approverId = null
    conditionsHit.push('superior_unavailable')
  }
  if (mode === 'superior' && approverId && input.policy?.superiorHourlyLimit !== undefined) {
    const usage = input.superiorUsage?.(approverId)
    if (usage === undefined || !Number.isSafeInteger(usage) || usage < 0) {
      mode = 'operator'
      approverId = null
      conditionsHit.push('superior_usage_unverifiable')
    } else if (usage >= input.policy.superiorHourlyLimit) {
      mode = 'operator'
      approverId = null
      conditionsHit.push('superior_rate_limit')
    }
  }
  return withDefaultApprovalDeadline(
    {
      mode,
      approverId,
      policyRevision: input.organization.directoryRevision,
      source: selected ? (overrides.length ? 'role' : 'global') : 'legacy',
      conditionsHit,
      ...(input.policy?.superiorHourlyLimit !== undefined
        ? { superiorHourlyLimit: input.policy.superiorHourlyLimit }
        : {}),
      escalations: [],
      ...(selected ? { rule: selected.rule } : {}),
      ...(selected?.rule.timeout
        ? { expiresAt: new Date(time + selected.rule.timeout.minutes * 60000).toISOString() }
        : {})
    },
    input.at
  )
}

const SUPERIOR_APPROVAL_TIMEOUT_MINUTES = 30
/** Old pending records use their original submission time, not the next inspection time. */
export function withDefaultApprovalDeadline(
  route: StudioApprovalRoute,
  submittedAt: string
): StudioApprovalRoute {
  if (route.mode !== 'superior' || route.rule?.timeout) {
    return route
  }
  return {
    ...route,
    rule: {
      ...(route.rule ?? { mode: 'superior' }),
      timeout: { minutes: SUPERIOR_APPROVAL_TIMEOUT_MINUTES, action: 'superior' }
    },
    expiresAt: new Date(
      Date.parse(submittedAt) + SUPERIOR_APPROVAL_TIMEOUT_MINUTES * 60_000
    ).toISOString()
  }
}

export function escalateApprovalRoute(
  route: StudioApprovalRoute,
  input: Context & { at: string }
): StudioApprovalRoute {
  const at = Date.parse(input.at)
  if (!Number.isFinite(at)) {
    throw new Error('studio_approval_invalid_time')
  }
  const timeout = route.rule?.timeout
  if (
    !timeout ||
    !route.expiresAt ||
    at < Date.parse(route.expiresAt) ||
    timeout.action === 'wait'
  ) {
    return route
  }
  if (route.mode === 'auto' || route.mode === 'forbidden') {
    return route
  }
  if (
    route.mode === 'operator' &&
    (timeout.action === 'operator' || timeout.action === 'superior')
  ) {
    return route
  }
  const prior = route.escalations.flatMap((entry) => (entry.from ? [entry.from] : []))
  let next =
    timeout.action === 'superior'
      ? route.mode === 'operator'
        ? null
        : resolveApprovalSuperior(input, [
            ...prior,
            ...(route.approverId ? [route.approverId] : [])
          ])
      : null
  if (next && route.superiorHourlyLimit !== undefined) {
    const usage = input.superiorUsage?.(next)
    if (
      usage === undefined ||
      !Number.isSafeInteger(usage) ||
      usage < 0 ||
      usage >= route.superiorHourlyLimit
    ) {
      next = null
    }
  }
  const mode = timeout.action === 'superior' ? (next ? 'superior' : 'operator') : timeout.action
  return {
    ...route,
    mode,
    approverId: next,
    expiresAt: new Date(at + timeout.minutes * 60000).toISOString(),
    escalations: [...route.escalations, { at: input.at, from: route.approverId, to: next }]
  }
}
