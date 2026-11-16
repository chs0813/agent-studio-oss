import {
  STUDIO_APPROVAL_KINDS,
  isStudioRuntimeApprovalKind,
  type StudioApprovalPolicy
} from '../../../../shared/studio-approval-policy'

const AUTO_KINDS = new Set([
  'human_required',
  'unknown_result',
  'conversation',
  'mention_grant',
  'discussion'
])

const OPERATOR_KINDS = new Set([
  'spend',
  'publish',
  'irreversible',
  'privacy',
  'native_tool',
  'external_agent'
])

/** Kinds the 总管 (CEO) decides directly in the delegated preset: they widen what Agents may do. */
const CHIEF_KINDS = new Set(['permission', 'external_agent'])
/** Kinds that stay with the operator in the delegated preset: money, publishing, no way back. */
const DELEGATED_OPERATOR_KINDS = new Set(['spend', 'publish', 'irreversible', 'privacy'])

export function applyStudioApprovalPreset(
  policy: StudioApprovalPolicy,
  preset: 'conservative' | 'balanced' | 'delegated'
): StudioApprovalPolicy {
  const global = { ...policy.global }
  if (preset === 'delegated') {
    for (const kind of STUDIO_APPROVAL_KINDS) {
      if (isStudioRuntimeApprovalKind(kind) || kind === 'claude_ai_connectors') {
        continue
      }
      const { approver: _kept, ...rest } = global[kind] ?? { mode: 'superior' as const }
      global[kind] = DELEGATED_OPERATOR_KINDS.has(kind)
        ? { ...rest, mode: 'operator' }
        : {
            ...rest,
            mode: AUTO_KINDS.has(kind) ? 'auto' : 'superior',
            ...(CHIEF_KINDS.has(kind) ? { approver: 'chief' as const } : {})
          }
    }
    return { ...policy, global }
  }
  for (const kind of STUDIO_APPROVAL_KINDS) {
    if (isStudioRuntimeApprovalKind(kind) || kind === 'claude_ai_connectors') {
      continue
    }
    global[kind] = {
      ...global[kind],
      mode:
        (preset === 'conservative' && kind !== 'discussion') || OPERATOR_KINDS.has(kind)
          ? 'operator'
          : AUTO_KINDS.has(kind)
            ? 'auto'
            : 'superior'
    }
  }
  return { ...policy, global }
}
