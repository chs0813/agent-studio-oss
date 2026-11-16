import { createHash } from 'node:crypto'
import type { WorkflowPromptInput } from '../../shared/agent-studio/workflow-input-receipt'
import type { WorkflowRunRecord } from '../../shared/agent-studio/workflow-types'
import type { JsonValue, WorkflowValueRefV2 } from '../../shared/agent-studio/workflow-v2-types'
import { formatPromptValue } from './workflow-data-plane-utils'

export function workflowPromptHash(text: string, domain: 'prompt' | 'value' = 'prompt'): string {
  return `sha256:${createHash('sha256').update(`studio-workflow-input:v1:${domain}\0`, 'utf8').update(text, 'utf8').digest('hex')}`
}

/** Only complete, materialized single-result bindings can certify exact review input. */
export function workflowPromptInput(
  bindingName: string,
  reference: WorkflowValueRefV2,
  value: JsonValue,
  run: WorkflowRunRecord
): WorkflowPromptInput | null {
  if (
    reference.kind !== 'node_output' ||
    reference.port !== 'result' ||
    reference.path !== undefined
  ) {
    return null
  }
  const node = run.nodes.find((entry) => entry.nodeId === reference.nodeId)
  const materialized = node?.valueRefs?.[0]
  const result = node?.resultRefs?.[0]
  if (
    !node ||
    node.status !== 'completed' ||
    !node.taskId ||
    !node.dispatchId ||
    node.valueRefs?.length !== 1 ||
    node.resultRefs?.length !== 1 ||
    materialized?.kind !== 'inline_json' ||
    !result ||
    formatPromptValue(materialized.value) !== formatPromptValue(value)
  ) {
    return null
  }
  return {
    bindingName,
    sourceNodeId: node.nodeId,
    sourceTaskId: node.taskId,
    sourceDispatchId: node.dispatchId,
    resultRefId: result.refId,
    valueRefId: materialized.refId,
    contentSha256: workflowPromptHash(formatPromptValue(value), 'value')
  }
}
