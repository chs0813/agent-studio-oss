import { createHash } from 'node:crypto'
import type { JsonValue } from '../../shared/agent-studio/workflow-v2-types'

/** Stable JSON used by both recovery input capture and eligibility verification. */
export function canonicalWorkflowRecoveryJson(value: JsonValue): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value)
  }
  if (Array.isArray(value)) {
    return `[${value.map(canonicalWorkflowRecoveryJson).join(',')}]`
  }
  return `{${Object.keys(value)
    .sort()
    .map(
      (key) =>
        `${JSON.stringify(key)}:${canonicalWorkflowRecoveryJson((value as Record<string, JsonValue>)[key])}`
    )
    .join(',')}}`
}

export function digestWorkflowRecoveryInput(value: JsonValue): `sha256:${string}` {
  return `sha256:${createHash('sha256').update(canonicalWorkflowRecoveryJson(value)).digest('hex')}`
}
