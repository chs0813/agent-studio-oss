import { createHash } from 'node:crypto'
import { normalizeAgentProviderSession } from '../../shared/agent-session-resume'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import type { NativeSessionPreparation } from '../../shared/native-session-preparation'
import type { NativeWorkflowExecutionAuthorityDeps } from './native-workflow-execution-authority-deps'
import type { NativeOrchestrationWorkflowRunInput } from './native-workflow-published-run-input'
import type { NativeWorkflowTaskGraphTaskNode } from './native-workflow-task-graph'
import { requireNativeWorkflowAgent } from './native-workflow-execution-policy'
import { nativeSessionBindingForManagedAgent } from '../task-bus/task-bus-native-session'
import { canonicalDirectory } from '../room-v2/room-v2-native-owner-paths'
import { prepareIsolatedNativeSession } from '../native-session/native-isolated-session-preparation'
import type { NativeWorkflowSessionStore } from './native-workflow-session-store'
import { prepareStudioSessionModel } from '../studio-staffing/studio-session-model-policy'
import { managedAgentWorkspaceHost } from '../native-session/managed-agent-workspace-host'

/** Creates no model turn and never adopts the new conversation as the Agent's private session. */
export async function prepareNativeWorkflowNodeSession(
  input: NativeOrchestrationWorkflowRunInput,
  node: NativeWorkflowTaskGraphTaskNode,
  deps: NativeWorkflowExecutionAuthorityDeps,
  sessions: NativeWorkflowSessionStore,
  assertCurrent?: () => void
): Promise<NativeSessionBinding> {
  const execution = input.executionWorkspaces?.get(node.nodeId)
  const sourceAgent = deps.agents
    .getManagedAgentInstances()
    .find((row) => row.id === node.task.targetAgentId)
  const agent = requireNativeWorkflowAgent(
    deps.agents,
    node.task.targetAgentId,
    execution ? (sourceAgent?.workspaceId ?? node.task.workspaceId) : node.task.workspaceId
  )
  if (agent.disabled) {
    throw new Error('managed_agent_disabled')
  }
  if (managedAgentWorkspaceHost(agent.workspaceId, deps.agents) !== 'local') {
    throw new Error('workflow_native_execution_host_unverifiable')
  }
  const source = nativeSessionBindingForManagedAgent(agent, deps.agents)
  const adapter = source ? deps.nativeSessionAdapters.get(source.agent) : undefined
  if (!source?.cwd || !adapter?.sendWithReceipt) {
    throw new Error('workflow_native_source_session_unavailable')
  }
  if (
    execution &&
    (execution.workspaceId !== node.task.workspaceId ||
      execution.executionHostId !== 'local' ||
      !deps.verifyExecutionWorkspace)
  ) {
    throw new Error('workflow_native_execution_workspace_unverifiable')
  }
  if (execution) {
    await deps.verifyExecutionWorkspace?.(execution)
  }
  assertCurrent?.()
  const approvedRoot = canonicalDirectory(execution?.cwd ?? source.cwd)
  const scope = {
    workflowRunId: input.request.workflowRunId,
    nodeId: node.nodeId,
    planHash: input.plan.planHash,
    agentId: agent.id,
    provider: source.agent,
    workspaceId: execution?.workspaceId ?? agent.workspaceId,
    executionHostId: 'local',
    approvedRoot,
    ...(execution ? { catalogWorkspace: true as const } : {})
  }
  const creationId = `workflow-node:${createHash('sha256').update(JSON.stringify(scope)).digest('hex').slice(0, 40)}`
  const creation: NativeSessionPreparation = {
    creationId,
    state: 'pending',
    sourceBinding: source,
    executionWorkspace: {
      workspaceId: scope.workspaceId,
      cwd: approvedRoot,
      executionHostId: scope.executionHostId
    }
  }
  let record = sessions.claim(scope, creation, source)
  const wasReady = record.creation.state === 'ready'
  const prepared = await prepareIsolatedNativeSession({
    adapter,
    creation: record.creation,
    binding: record.binding,
    save: (next, binding) => {
      record = sessions.save(record, next, binding)
    },
    errorPrefix: 'workflow_native_session',
    assertCurrent,
    isReservedSession: (candidate) =>
      sessions.reserved(candidate, scope.workflowRunId, scope.nodeId) ||
      deps.agents
        .getManagedAgentInstances()
        .some(
          (instance) =>
            instance.system === candidate.agent &&
            normalizeAgentProviderSession(instance.providerSession)?.id === candidate.sessionId
        )
  })
  assertCurrent?.()
  if (!wasReady) {
    await prepareStudioSessionModel(prepared.binding, adapter, true)
  }
  return prepared.binding
}
