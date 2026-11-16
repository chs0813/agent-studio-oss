import type { WorkflowExecutionPlan } from '../../shared/agent-studio/workflow-v2-types'
import type {
  WorkflowDefinition,
  WorkflowNodeDefinition,
  WorkflowTaskSpec
} from '../../shared/agent-studio/workflow-types'
import type { OrchestrationDb } from '../runtime/orchestration/db'
import type { TaskRow } from '../runtime/orchestration/types'
import { approvalTaskSpec, type WorkflowApprovalSpec } from './native-workflow-approval'

export type WorkflowFanInSpec = NonNullable<WorkflowNodeDefinition['fanIn']>

/**
 * Node-level to task-level mapping for the native orchestration authority.
 *
 * Why: upstream already owns dependency gating — `tasks.deps` plus `promoteReadyTasks`
 * is a fan-in contract (a task becomes `ready` only once every dependency is
 * `completed`) — so this layer translates the compiled V2 plan into that shape instead
 * of growing a second scheduler beside it.
 */
type NativeWorkflowGraphNodeBase = {
  nodeId: string
  /** Topological index from the compiled plan; the only ordering authority. */
  order: number
  title: string
  /** Upstream node ids, already resolved by `adaptWorkflowV2ToV1`. */
  dependsOn: string[]
}

/**
 * Every kind owns a native task, so upstream `promoteReadyTasks` gates them identically.
 * They differ in what that task's work is: a `task` node dispatches a provider turn, a
 * `fan_in` node aggregates its inputs in the data plane, and an `approval` node waits on a
 * decision gate. Neither of the latter two is ever dispatched.
 */
export type NativeWorkflowTaskGraphNode =
  | (NativeWorkflowGraphNodeBase & { kind: 'task'; task: WorkflowTaskSpec })
  | (NativeWorkflowGraphNodeBase & { kind: 'fan_in'; fanIn: WorkflowFanInSpec })
  | (NativeWorkflowGraphNodeBase & { kind: 'approval'; approvalPrompt: WorkflowApprovalSpec })

export type NativeWorkflowTaskGraphTaskNode = Extract<NativeWorkflowTaskGraphNode, { kind: 'task' }>

export type NativeWorkflowTaskGraph = {
  title: string
  nodes: NativeWorkflowTaskGraphNode[]
}

/**
 * `definition` must be the output of `adaptWorkflowV2ToV1`, which owns both the
 * supported-subset gate and the `dependsOn` derivation (explicit edges plus implicit
 * `node_output` references). Recomputing either here would fork the contract.
 */
export function planNativeWorkflowTaskGraph(
  definition: WorkflowDefinition,
  plan: WorkflowExecutionPlan
): NativeWorkflowTaskGraph {
  const orderByNodeId = new Map(plan.nodes.map((node) => [node.id, node.order]))
  const nodes = definition.nodes.map((node): NativeWorkflowTaskGraphNode => {
    const order = orderByNodeId.get(node.id)
    if (order === undefined) {
      throw new Error('workflow_native_task_graph_plan_node_missing')
    }
    const base = { nodeId: node.id, order, title: node.title, dependsOn: [...node.dependsOn] }
    if (node.kind === 'task') {
      if (!node.task) {
        throw new Error('workflow_native_task_graph_task_spec_missing')
      }
      return { ...base, kind: 'task', task: node.task }
    }
    if (node.kind === 'fan_in') {
      if (!node.fanIn) {
        throw new Error('workflow_native_task_graph_fan_in_spec_missing')
      }
      return { ...base, kind: 'fan_in', fanIn: node.fanIn }
    }
    if (node.kind === 'approval') {
      // Why the prompt is required rather than defaulted: it is the question the gate will ask,
      // so an approval node without one would block a run on an empty prompt.
      if (!node.approvalPrompt) {
        throw new Error('workflow_native_task_graph_approval_prompt_required')
      }
      return { ...base, kind: 'approval', approvalPrompt: node.approvalPrompt }
    }
    // Why this is unreachable rather than a policy: `WorkflowNodeKindSchema` is the closed set
    // above, so a new kind must be handled here before it can reach the native path.
    throw new Error('workflow_native_task_graph_node_kind_unsupported')
  })
  if (nodes.length === 0) {
    throw new Error('workflow_native_task_graph_empty')
  }
  nodes.sort((left, right) => left.order - right.order)
  assertDependenciesPrecedeDependents(nodes)
  return { title: definition.title, nodes }
}

export type NativeWorkflowTaskMaterialization = {
  /** Created in graph order, so index i depends only on rows already written. */
  tasks: TaskRow[]
  taskIdByNodeId: ReadonlyMap<string, string>
}

/**
 * Writes the graph as native tasks. `createTask` refuses a dependency that is unknown
 * or belongs to another run, so graph order is a precondition here rather than a
 * convenience: a row may only reference rows already inserted.
 */
export function materializeNativeWorkflowTaskGraph(
  db: OrchestrationDb,
  runId: string,
  graph: NativeWorkflowTaskGraph
): NativeWorkflowTaskMaterialization {
  const taskIdByNodeId = new Map<string, string>()
  const tasks: TaskRow[] = []
  for (const node of graph.nodes) {
    const deps = node.dependsOn.map((dependencyNodeId) => {
      const taskId = taskIdByNodeId.get(dependencyNodeId)
      if (taskId === undefined) {
        throw new Error('workflow_native_task_graph_dependency_unmaterialized')
      }
      return taskId
    })
    const task = db.createTask({
      runId,
      taskTitle: node.title,
      displayName: graph.title,
      spec: nodeTaskSpec(node),
      deps
    })
    taskIdByNodeId.set(node.nodeId, task.id)
    tasks.push(task)
  }
  return { tasks, taskIdByNodeId }
}

/**
 * A fan-in task's work is aggregation rather than dispatch, so its spec *is* the
 * aggregation contract. The data plane owns the value (`WorkflowDataPlane.materializeFanIn`).
 *
 * Exported because the aggregation executor verifies a bound task still carries the
 * contract its node declares; the spec is the only durable copy of it.
 */
export function fanInTaskSpec(fanIn: WorkflowFanInSpec): string {
  return `fan_in:${fanIn.mode}:${fanIn.require}`
}

/**
 * Every node's spec states what its Task's work is, because two of the three kinds are never
 * dispatched and a Task row is the only place that distinction is durable.
 */
function nodeTaskSpec(node: NativeWorkflowTaskGraphNode): string {
  if (node.kind === 'fan_in') {
    return fanInTaskSpec(node.fanIn)
  }
  if (node.kind === 'approval') {
    return approvalTaskSpec(node.approvalPrompt)
  }
  return node.task.prompt
}

function assertDependenciesPrecedeDependents(nodes: readonly NativeWorkflowTaskGraphNode[]): void {
  const position = new Map<string, number>()
  nodes.forEach((node, index) => position.set(node.nodeId, index))
  nodes.forEach((node, index) => {
    for (const dependencyNodeId of node.dependsOn) {
      const dependencyIndex = position.get(dependencyNodeId)
      // Why: the graph must be self-contained and already ordered, otherwise a row
      // would reference a dependency that is either missing or not yet written.
      if (dependencyIndex === undefined || dependencyIndex >= index) {
        throw new Error('workflow_native_task_graph_dependency_order_violated')
      }
    }
  })
}

/**
 * The materialization's own completeness assertion: every graph node must have a row, or a
 * node would be dispatched with no Task to record it on. Exported so the execution authority
 * cannot re-derive it and skip the check.
 */
export function requireMaterializedTaskId(
  taskIdByNodeId: ReadonlyMap<string, string>,
  nodeId: string
): string {
  const taskId = taskIdByNodeId.get(nodeId)
  if (taskId === undefined) {
    throw new Error('workflow_native_task_graph_task_unmaterialized')
  }
  return taskId
}
