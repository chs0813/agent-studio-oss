import type { StudioPendingAction } from '../../../../shared/studio-pending-actions'

/**
 * Pending items are two different kinds of work for the operator: a decision only they can make
 * (approve, answer, accept), and a system fault that is only reported (a failed or held delivery,
 * a quota pause, an automation failure) and usually clears by itself or is handled by operations.
 */
export function isSystemFaultAction(item: StudioPendingAction): boolean {
  const { target } = item
  if (target.kind === 'room_attention') {
    return target.category === 'delivery_failed' || target.category === 'held'
  }
  return target.kind === 'quota' || target.kind === 'automation'
}

export function splitPendingActions(items: readonly StudioPendingAction[]): {
  decisions: StudioPendingAction[]
  faults: StudioPendingAction[]
} {
  return {
    decisions: items.filter((item) => !isSystemFaultAction(item)),
    faults: items.filter(isSystemFaultAction)
  }
}
