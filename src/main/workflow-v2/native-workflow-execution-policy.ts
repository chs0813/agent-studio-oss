import type { WorkflowDefinition, WorkflowTaskSpec } from '../../shared/agent-studio/workflow-types'
import { MAX_NATIVE_TASK_ATTEMPTS } from '../../shared/agent-studio/workflow-native-execution-eligibility'
import type { NativeWorkflowExecutionAuthorityDeps } from './native-workflow-execution-authority-deps'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'

/** Historical continuation keeps the original task, output and identity constraints. */
export function assertNativeDefinitionTaskConstraints(definition: WorkflowDefinition): void {
  for (const node of definition.nodes) {
    if (node.task) {
      assertNativeTaskSpecConstraints(node.task)
    }
  }
}

export function assertNativeWorkflowDataPlaneAvailable(
  definition: WorkflowDefinition,
  workflowDataPlaneAvailable: boolean
): void {
  const requiresDataPlane = definition.nodes.some(
    (node) => node.kind === 'fan_in' || Object.keys(node.task?.bindings ?? {}).length > 0
  )
  if (requiresDataPlane && !workflowDataPlaneAvailable) {
    throw new Error('workflow_native_data_plane_unavailable')
  }
}

export function assertNativeTaskSpecConstraints(task: WorkflowTaskSpec): void {
  const attempts = task.maxAttempts ?? 0
  if (!Number.isInteger(attempts) || attempts < 1 || attempts > MAX_NATIVE_TASK_ATTEMPTS) {
    throw new Error('workflow_native_retry_limit_exceeded')
  }
  if (!['reply_ref', 'structured'].includes(task.output?.mode ?? '')) {
    throw new Error('workflow_native_output_mode_unsupported')
  }
}

export function requireNativeWorkflowAgent(
  agents: NativeWorkflowExecutionAuthorityDeps['agents'],
  agentId: string,
  workspaceId: string
): ManagedAgentInstance {
  const agent = agents.getManagedAgentInstances().find((item) => item.id === agentId)
  if (!agent || agent.workspaceId !== workspaceId) {
    throw new Error('workflow_native_target_agent_unavailable')
  }
  return agent
}
