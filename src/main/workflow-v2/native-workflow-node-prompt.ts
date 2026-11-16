import type { WorkflowResolvedPrompt } from '../../shared/agent-studio/workflow-input-receipt'
import type { NativeWorkflowExecutionAuthorityDeps } from './native-workflow-execution-authority-deps'
import type { NativeWorkflowNodeTurnTarget } from './native-workflow-run-driver'
import { projectNativeWorkflowRun } from './native-workflow-run-projection'

export async function resolveNativeWorkflowNodePrompt(
  deps: NativeWorkflowExecutionAuthorityDeps,
  target: NativeWorkflowNodeTurnTarget
): Promise<string | WorkflowResolvedPrompt> {
  if (!target.task.bindings || Object.keys(target.task.bindings).length === 0) {
    return target.task.workContext
      ? `${target.task.workContext}\n\n${target.task.prompt}`
      : target.task.prompt
  }
  const dataPlane = deps.workflowDataPlane
  if (!dataPlane) {
    throw new Error('workflow_native_data_plane_unavailable')
  }
  const run = projectNativeWorkflowRun(deps.orchestrationDb, target.binding)
  const node = run.nodes.find((entry) => entry.nodeId === target.node.node_id)
  if (!node) {
    throw new Error('workflow_native_run_node_not_bound')
  }
  return dataPlane.resolvePromptWithEvidence({ task: target.task, run, node })
}
