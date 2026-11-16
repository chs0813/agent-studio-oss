import type { NativeWorkflowExecutionAuthorityDeps } from './native-workflow-execution-authority-deps'
import type { NativeOrchestrationWorkflowRunInput } from './native-workflow-published-run-input'
import type {
  NativeWorkflowExecutionBindingRepository,
  NativeWorkflowNodeExecution
} from './native-workflow-execution-binding-repository'
import { adaptWorkflowV2ToV1 } from './workflow-v2-runtime-adapter'
import { assertNativeWorkflowDataPlaneAvailable } from './native-workflow-execution-policy'
import {
  assertReplayIdentity,
  nativeWorkflowCoordinatorKey,
  requireExecutableNativeGraph
} from './native-workflow-launch-policy'
import { resolveNativeWorkflowNodeProvider } from './native-workflow-provider-resolution'
import type { NativeWorkflowSessionStore } from './native-workflow-session-store'
import {
  planNativeWorkflowTaskGraph,
  materializeNativeWorkflowTaskGraph,
  requireMaterializedTaskId
} from './native-workflow-task-graph'

/** The original native run, complete task graph and workflow mapping commit before any provider turn. */
export function launchNativeWorkflow(
  input: NativeOrchestrationWorkflowRunInput,
  deps: NativeWorkflowExecutionAuthorityDeps,
  bindings: NativeWorkflowExecutionBindingRepository,
  admittedTargets?: ReadonlyMap<string, NativeWorkflowNodeExecution>,
  sessions?: NativeWorkflowSessionStore
) {
  if (
    input.published.definition.lifecycle !== 'published' ||
    input.request.workflowId !== input.published.definition.workflowId ||
    input.request.version !== input.published.definition.version ||
    input.plan.workflowId !== input.request.workflowId ||
    input.plan.definitionVersion !== input.request.version
  ) {
    throw new Error('workflow_native_published_identity_mismatch')
  }
  const normalized = adaptWorkflowV2ToV1(
    input.published.definition,
    input.plan,
    input.request.input
  )
  const definition = input.workContext
    ? {
        ...normalized,
        nodes: normalized.nodes.map((node) =>
          node.task ? { ...node, task: { ...node.task, workContext: input.workContext } } : node
        )
      }
    : normalized
  assertNativeWorkflowDataPlaneAvailable(definition, Boolean(deps.workflowDataPlane))
  const graph = planNativeWorkflowTaskGraph(definition, input.plan)
  const entry = requireExecutableNativeGraph(graph)
  const executions = new Map<string, NativeWorkflowNodeExecution>()
  for (const node of graph.nodes) {
    if (node.kind !== 'task' || (!admittedTargets && node !== entry)) {
      continue
    }
    const expected = admittedTargets?.get(node.nodeId)
    if (admittedTargets && !expected) {
      throw new Error('workflow_native_target_snapshot_missing')
    }
    const prepared = sessions?.get(input.request.workflowRunId, node.nodeId)
    if (prepared && prepared.planHash !== input.plan.planHash) {
      throw new Error('workflow_native_session_scope_changed')
    }
    const { providerBinding } = resolveNativeWorkflowNodeProvider(
      deps,
      node.task,
      expected,
      prepared?.creation.state === 'ready' ? prepared.binding : undefined
    )
    // Freeze admitted targets before any turn can change another node’s Agent binding.
    executions.set(node.nodeId, {
      target_agent_id: node.task.targetAgentId,
      provider: providerBinding.agent,
      provider_session_id: providerBinding.sessionId,
      ...(expected?.execution_host_id && expected.approved_root
        ? {
            execution_host_id: expected.execution_host_id,
            approved_root: expected.approved_root
          }
        : {})
    })
  }
  const db = deps.orchestrationDb.db
  db.exec('BEGIN IMMEDIATE')
  try {
    const existing = bindings.get(input.request.workflowRunId)
    if (existing) {
      assertReplayIdentity(existing, input)
      db.exec('COMMIT')
      return { binding: existing, created: false }
    }
    const run = deps.orchestrationDb.createRun({
      objective: `${definition.title} [${input.request.workflowRunId}]`,
      coordinatorHandle: nativeWorkflowCoordinatorKey(input.request.workflowRunId),
      coordinatorPaneKey: nativeWorkflowCoordinatorKey(input.request.workflowRunId)
    })
    const materialized = materializeNativeWorkflowTaskGraph(deps.orchestrationDb, run.id, graph)
    const binding = bindings.insert({
      workflow_run_id: input.request.workflowRunId,
      correlation_id: input.request.correlationId,
      definition_version: input.published.definition.version,
      execution_plan_hash: input.plan.planHash,
      definition_json: JSON.stringify(definition),
      native_run_id: run.id,
      created_at: (deps.now?.() ?? new Date()).toISOString(),
      nodes: graph.nodes.map((node) => ({
        node_id: node.nodeId,
        ordinal: node.order,
        native_task_id: requireMaterializedTaskId(materialized.taskIdByNodeId, node.nodeId),
        execution: executions.get(node.nodeId) ?? null
      }))
    })
    db.exec('COMMIT')
    return { binding, created: true }
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}
