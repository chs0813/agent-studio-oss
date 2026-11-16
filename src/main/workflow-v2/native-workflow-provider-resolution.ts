import type { WorkflowTaskSpec } from '../../shared/agent-studio/workflow-types'
import type {
  NativeSessionAdapter,
  NativeSessionBinding
} from '../../shared/native-session-adapter-types'
import { nativeSessionBindingForManagedAgent } from '../task-bus/task-bus-native-session'
import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host'
import { canonicalDirectory } from '../room-v2/room-v2-native-owner-paths'
import { managedAgentWorkspaceHost } from '../native-session/managed-agent-workspace-host'
import { requireNativeWorkflowAgent } from './native-workflow-execution-policy'
import type { NativeWorkflowExecutionAuthorityDeps } from './native-workflow-execution-authority-deps'
import type { NativeWorkflowNodeExecution } from './native-workflow-execution-binding-repository'

export function resolveNativeWorkflowNodeProvider(
  deps: Pick<NativeWorkflowExecutionAuthorityDeps, 'agents' | 'nativeSessionAdapters'>,
  taskSpec: WorkflowTaskSpec,
  admittedExecution?: NativeWorkflowNodeExecution | null,
  preparedBinding?: NativeSessionBinding | null
): {
  providerBinding: NativeSessionBinding
  adapter: NativeSessionAdapter
  /** The host + root this turn is authorized under, frozen from the grounded provider binding. */
  executionAuthority: { executionHostId: string; approvedRoot: string }
} {
  if (taskSpec.nativeSessionMode === 'isolated' && !preparedBinding) {
    throw new Error('workflow_native_isolated_session_preparation_required')
  }
  const sourceAgent = deps.agents
    .getManagedAgentInstances()
    .find((row) => row.id === taskSpec.targetAgentId)
  const agent = requireNativeWorkflowAgent(
    deps.agents,
    taskSpec.targetAgentId,
    taskSpec.nativeSessionMode === 'isolated' && preparedBinding
      ? (sourceAgent?.workspaceId ?? taskSpec.workspaceId)
      : taskSpec.workspaceId
  )
  if (!admittedExecution && agent.disabled) {
    throw new Error('managed_agent_disabled')
  }
  const providerBinding =
    taskSpec.nativeSessionMode === 'isolated'
      ? preparedBinding
      : nativeSessionBindingForManagedAgent(agent, deps.agents)
  if (!providerBinding) {
    throw new Error('workflow_native_provider_session_unavailable')
  }
  if (
    taskSpec.nativeSessionMode === 'isolated' &&
    (providerBinding.agent !== agent.system ||
      providerBinding.managedAgentId !== agent.id ||
      managedAgentWorkspaceHost(agent.workspaceId, deps.agents) !== 'local')
  ) {
    throw new Error('workflow_native_prepared_binding_unverifiable')
  }
  if (
    admittedExecution &&
    (admittedExecution.target_agent_id !== taskSpec.targetAgentId ||
      admittedExecution.provider !== providerBinding.agent ||
      admittedExecution.provider_session_id !== providerBinding.sessionId)
  ) {
    throw new Error('workflow_native_binding_execution_conflict')
  }
  const adapter = deps.nativeSessionAdapters.get(providerBinding.agent)
  if (!adapter?.sendWithReceipt) {
    throw new Error('workflow_native_provider_receipt_unavailable')
  }
  if (taskSpec.maxAttempts > 1 && adapter.supportsSendGuard !== true) {
    throw new Error('workflow_native_retry_guard_unavailable')
  }
  // Missing roots leave artifact certification unverifiable without widening task dispatch policy.
  const approvedRoot = canonicalRootOrEmpty(providerBinding.cwd)
  if (
    taskSpec.nativeSessionMode === 'isolated' &&
    (!approvedRoot ||
      (admittedExecution?.approved_root && admittedExecution.approved_root !== approvedRoot))
  ) {
    throw new Error('workflow_native_execution_root_unverifiable')
  }
  const executionAuthority = { executionHostId: LOCAL_EXECUTION_HOST_ID, approvedRoot }
  return { providerBinding, adapter, executionAuthority }
}

/** The canonical root of a workspace path, or '' when it cannot be pinned. Never throws. */
function canonicalRootOrEmpty(cwd: string | null | undefined): string {
  if (!cwd) {
    return ''
  }
  try {
    return canonicalDirectory(cwd)
  } catch {
    // An absent or non-directory workspace freezes no root; reads fail closed on the empty root.
    return ''
  }
}
