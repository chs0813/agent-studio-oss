import type { NativeWorkflowExecutionAuthorityDeps } from './native-workflow-execution-authority-deps'
import type { NativeOrchestrationWorkflowRunInput } from './native-workflow-published-run-input'
import { adaptWorkflowV2ToV1 } from './workflow-v2-runtime-adapter'
import { resolveNativeWorkflowNodeProvider } from './native-workflow-provider-resolution'
import { planNativeWorkflowTaskGraph } from './native-workflow-task-graph'
import { requireExecutableNativeGraph } from './native-workflow-launch-policy'
import type { NativeWorkflowNodeExecution } from './native-workflow-execution-binding-repository'
import type { NativeWorkflowSessionStore } from './native-workflow-session-store'
import { prepareNativeWorkflowNodeSession } from './native-workflow-node-sessions'

export async function prepareNativeWorkflowTargets(
  input: NativeOrchestrationWorkflowRunInput,
  deps: NativeWorkflowExecutionAuthorityDeps,
  assertCurrent?: () => void,
  sessions?: NativeWorkflowSessionStore
) {
  await prepareNativeWorkflowSessions(input, deps, assertCurrent)
  const definition = adaptWorkflowV2ToV1(
    input.published.definition,
    input.plan,
    input.request.input
  )
  const graph = planNativeWorkflowTaskGraph(definition, input.plan)
  requireExecutableNativeGraph(graph)
  const targets = new Map<string, NativeWorkflowNodeExecution>()
  for (const node of graph.nodes) {
    if (node.kind !== 'task') {
      continue
    }
    if (node.task.nativeSessionMode === 'isolated' && !sessions) {
      throw new Error('workflow_native_isolated_session_preparation_required')
    }
    const prepared =
      node.task.nativeSessionMode === 'isolated' && sessions
        ? await prepareNativeWorkflowNodeSession(input, node, deps, sessions, assertCurrent)
        : undefined
    const { providerBinding, executionAuthority } = resolveNativeWorkflowNodeProvider(
      deps,
      node.task,
      undefined,
      prepared
    )
    targets.set(node.nodeId, {
      target_agent_id: node.task.targetAgentId,
      provider: providerBinding.agent,
      provider_session_id: providerBinding.sessionId,
      execution_host_id: executionAuthority.executionHostId,
      approved_root: executionAuthority.approvedRoot
    })
  }
  assertCurrent?.()
  return targets
}

export async function prepareNativeWorkflowSessions(
  input: NativeOrchestrationWorkflowRunInput,
  deps: NativeWorkflowExecutionAuthorityDeps,
  assertCurrent?: () => void
): Promise<void> {
  const definition = adaptWorkflowV2ToV1(
    input.published.definition,
    input.plan,
    input.request.input
  )
  const agentIds = new Set(
    definition.nodes.flatMap((node) => (node.task ? [node.task.targetAgentId] : []))
  )
  for (const agentId of agentIds) {
    const agent = deps.agents.getManagedAgentInstances().find((entry) => entry.id === agentId)
    const codexPending = agent?.system === 'codex' && agent.providerSessionLifecycle !== 'durable'
    if (agent?.providerSession && !codexPending) {
      continue
    }
    if (!deps.prepareAgentSession) {
      if (codexPending) {
        throw new Error('workflow_managed_codex_session_preparation_unavailable')
      }
      continue
    }
    assertCurrent?.()
    await deps.prepareAgentSession(agentId)
    assertCurrent?.()
  }
}
