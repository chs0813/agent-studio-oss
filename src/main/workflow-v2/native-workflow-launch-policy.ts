import { createHash } from 'node:crypto'
import type { NativeWorkflowExecutionBinding } from './native-workflow-execution-binding-repository'
import type { NativeWorkflowTaskGraph } from './native-workflow-task-graph'
import type { NativeOrchestrationWorkflowRunInput } from './native-workflow-published-run-input'
import { assertNativeTaskSpecConstraints } from './native-workflow-execution-policy'

export function requireExecutableNativeGraph(graph: NativeWorkflowTaskGraph) {
  assertNativeGraphTaskConstraints(graph)
  return graph.nodes.find((node) => node.kind === 'task') ?? null
}
export function assertNativeGraphTaskConstraints(graph: NativeWorkflowTaskGraph): void {
  for (const node of graph.nodes) {
    if (node.kind === 'task') {
      assertNativeTaskSpecConstraints(node.task)
    }
  }
}
export function assertReplayIdentity(
  binding: NativeWorkflowExecutionBinding,
  input: NativeOrchestrationWorkflowRunInput
): void {
  if (
    binding.correlation_id !== input.request.correlationId ||
    binding.definition_version !== input.published.definition.version ||
    binding.execution_plan_hash !== input.plan.planHash
  ) {
    throw new Error('workflow_native_run_identity_conflict')
  }
}
export function nativeWorkflowCoordinatorKey(workflowRunId: string): string {
  return `studio-workflow:${createHash('sha256').update(workflowRunId).digest('hex').slice(0, 24)}`
}
