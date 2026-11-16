import type { WorkflowReviewExecutionReader } from './workflow-review-execution-reader'
import { isDeepStrictEqual } from 'node:util'
import {
  WorkflowReviewRunBindingSchema,
  type WorkflowReviewContractIpcCreateRequest
} from '../../shared/agent-studio/workflow-review-contract'
import {
  WorkflowRunRecordSchema,
  type WorkflowRunRecord
} from '../../shared/agent-studio/workflow-types'
/** A selected Room is explicit review scope, never inferred from attention/member overlap. */
export function resolveWorkflowReviewRunBinding(
  request: WorkflowReviewContractIpcCreateRequest,
  candidate: WorkflowRunRecord | null,
  identity: ReturnType<WorkflowReviewExecutionReader['getExecutionIdentity']>
) {
  if (!candidate) {
    throw new Error('workflow_review_run_not_found')
  }
  const run = WorkflowRunRecordSchema.parse(candidate)
  if (run.executionAuthority !== 'native_orchestration' && run.executionAuthority !== 'n8n') {
    throw new Error('workflow_review_native_authority_required')
  }
  if (
    run.workflowRunId !== request.workflowRunId ||
    run.definition.workflowId !== request.workflowId
  ) {
    throw new Error('workflow_review_run_identity_mismatch')
  }
  if (
    !run.definition.nodes.some(
      (node) =>
        node.kind === 'task' && node.task?.targetAgentId === request.participantAgentIds.executor
    )
  ) {
    throw new Error('workflow_review_executor_not_in_run')
  }
  if (
    !identity ||
    run.correlationId !== identity.correlationId ||
    run.definitionVersion !== identity.definitionVersion ||
    run.executionPlanHash !== identity.executionPlanHash ||
    (run.executionAuthority === 'n8n' &&
      (!run.n8nExecution || !isDeepStrictEqual(run.n8nExecution, identity.n8nExecution))) ||
    run.nodes.some((node) => node.runId !== identity.nativeRunId || !node.taskId)
  ) {
    throw new Error('workflow_review_native_binding_invalid')
  }
  return WorkflowReviewRunBindingSchema.parse({
    executionAuthority: run.executionAuthority,
    ...identity
  })
}
