import type { WorkflowRunRecord } from '../../shared/agent-studio/workflow-types'

export function readWorkflowAuthority(
  legacy: WorkflowRunRecord | null,
  native: WorkflowRunRecord | null
) {
  if (legacy && native) {
    // Why: one workflow run ID must never resolve to two durable execution authorities.
    throw new Error('workflow_execution_authority_conflict')
  }
  return native ?? legacy
}

export function mergeWorkflowAuthorities(legacy: WorkflowRunRecord[], native: WorkflowRunRecord[]) {
  const nativeIds = new Set(native.map((run) => run.workflowRunId))
  if (legacy.some((run) => nativeIds.has(run.workflowRunId))) {
    throw new Error('workflow_execution_authority_conflict')
  }
  return [...legacy, ...native].toSorted((left, right) =>
    right.updatedAt.localeCompare(left.updatedAt)
  )
}
