import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import type { NativeWorkflowExecutionBinding } from './native-workflow-execution-binding-repository'
import type { NativeWorkflowSessionStore } from './native-workflow-session-store'

export type NativeWorkflowNodeSessionSource = {
  binding: NativeSessionBinding
  workspaceId: string
  executionHostId: string
}

/** Validate the recorded session after the execution owner verifies a dispatch receipt. */
export function readNativeWorkflowNodeSession(
  sessions: NativeWorkflowSessionStore,
  binding: NativeWorkflowExecutionBinding | null,
  nodeId: string
): NativeWorkflowNodeSessionSource | null {
  const node = binding?.nodes.find((entry) => entry.node_id === nodeId)
  const execution = node?.execution
  if (!binding || !execution || !execution.execution_host_id || !execution.approved_root) {
    return null
  }
  const prepared = sessions.get(binding.workflow_run_id, nodeId)
  if (!prepared || prepared.creation.state !== 'ready') {
    return null
  }
  if (
    prepared.planHash !== binding.execution_plan_hash ||
    prepared.agentId !== execution.target_agent_id ||
    prepared.binding.agent !== execution.provider ||
    prepared.binding.sessionId !== execution.provider_session_id ||
    prepared.executionHostId !== execution.execution_host_id ||
    prepared.approvedRoot !== execution.approved_root ||
    prepared.binding.cwd !== execution.approved_root
  ) {
    throw new Error('workflow_native_session_source_unverifiable')
  }
  return {
    binding: structuredClone(prepared.binding),
    workspaceId: prepared.workspaceId,
    executionHostId: prepared.executionHostId
  }
}
