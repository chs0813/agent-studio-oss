import type { ValueRef } from '../../shared/agent-studio/collaboration-kernel-types'

const INTENT_SCHEMA = 'task-bus-dispatch-intent.v1'
const ACCEPTANCE_SCHEMA = 'task-bus-outcome-acceptance.v1'

export function isTaskBusDispatchControlValueRef(
  ref: Pick<ValueRef, 'schemaId' | 'refId'>
): boolean {
  return (
    [INTENT_SCHEMA, ACCEPTANCE_SCHEMA].includes(ref.schemaId ?? '') ||
    ref.refId.startsWith('task-bus:intent:') ||
    ref.refId.startsWith('task-bus:acceptance:')
  )
}
