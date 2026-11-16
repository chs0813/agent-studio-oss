import type {
  ArtifactRef,
  ResultRef,
  ValueRef
} from '../../shared/agent-studio/collaboration-kernel-types'
import type {
  WorkflowNodeDefinition,
  WorkflowNodeRun,
  WorkflowRunRecord
} from '../../shared/agent-studio/workflow-types'
import type { OrchestrationDb } from '../runtime/orchestration/db'
import type { WorkflowDataPlane } from '../workflow/workflow-data-plane'
import { uniqueReferences, workflowFailureCode } from '../workflow/workflow-data-plane-utils'
import {
  NativeWorkflowExecutionBindingRepository,
  type NativeWorkflowExecutionBinding
} from './native-workflow-execution-binding-repository'
import { projectNativeWorkflowRun } from './native-workflow-run-projection'
import { fanInTaskSpec } from './native-workflow-task-graph'

/**
 * Native aggregation executor for fan-in nodes.
 *
 * Upstream `tasks.deps` plus `promoteReadyTasks` already gate a fan-in task: it turns
 * `ready` only once every input node is `completed`. That gate is free, so this module
 * adds no scheduler and no second terminal-state owner — it answers exactly one
 * question, "this fan-in task is ready; what is its result?", and writes that answer
 * back through the native Task the mapper already created.
 *
 * The value itself comes from `WorkflowDataPlane.materializeFanIn`, which the legacy
 * Aggregation stays in the original data plane; the native runtime owns scheduling.
 */

/** What this sweep did with one `ready` fan-in Task. */
export type NativeWorkflowFanInOutcome = Readonly<{
  taskId: string
  status: 'completed' | 'blocked'
  /** Present only when the sweep had to block the Task instead of aggregating. */
  reason?: string
}>

export type NativeWorkflowFanInSettlement = Readonly<{
  /** One entry per `ready` fan-in Task this sweep acted on, in binding order. */
  outcomes: readonly NativeWorkflowFanInOutcome[]
}>

export type NativeWorkflowFanInAggregationDeps = Readonly<{
  db: OrchestrationDb
  /**
   * The aggregation owner. Absent only while no production path can reach a ready
   * fan-in Task; when it is absent the sweep blocks rather than leaving a Task
   * `ready`, because a `ready` Task nobody will ever dispatch is the one state the
   * legacy dispatcher would happily hand to a worker terminal.
   */
  workflowDataPlane?: WorkflowDataPlane
  /** Restrict the sweep to one run; a dependency can only gate its own run. */
  workflowRunId?: string
}>

export async function settleReadyNativeWorkflowFanInTasks(
  deps: NativeWorkflowFanInAggregationDeps
): Promise<NativeWorkflowFanInSettlement> {
  const candidates = selectReadyFanInCandidates(deps)
  const outcomes: NativeWorkflowFanInOutcome[] = []
  for (const candidate of candidates) {
    outcomes.push(await settleCandidate(deps, candidate))
  }
  return { outcomes }
}

/** A fan-in Task that is `ready` and therefore owes its run exactly one aggregation. */
type NativeWorkflowFanInCandidate = Readonly<{
  run: WorkflowRunRecord
  node: WorkflowNodeRun
  definition: WorkflowNodeDefinition
  taskId: string
}>

function selectReadyFanInCandidates(
  deps: NativeWorkflowFanInAggregationDeps
): NativeWorkflowFanInCandidate[] {
  const bindings = new NativeWorkflowExecutionBindingRepository(deps.db)
  const selected = deps.workflowRunId
    ? [bindings.get(deps.workflowRunId)].filter(
        (binding): binding is NativeWorkflowExecutionBinding => binding !== null
      )
    : bindings.list()
  const candidates: NativeWorkflowFanInCandidate[] = []
  for (const binding of selected) {
    const run = projectNativeWorkflowRun(deps.db, binding)
    for (const node of run.nodes) {
      if (node.kind !== 'fan_in' || !node.taskId) {
        continue
      }
      // Why: `pending` and `ready` both project as `queued`, so readiness has to come
      // from the native Task — the only status owner. Aggregating a `pending` fan-in
      // would read an input that is not completed yet and block a Task that is fine.
      const task = deps.db.getTask(node.taskId)
      if (task?.status !== 'ready') {
        continue
      }
      const definition = run.definition.nodes.find((entry) => entry.id === node.nodeId)
      if (!definition) {
        throw new Error('workflow_native_fan_in_definition_missing')
      }
      candidates.push({ run, node, definition, taskId: task.id })
    }
  }
  return candidates
}

async function settleCandidate(
  deps: NativeWorkflowFanInAggregationDeps,
  candidate: NativeWorkflowFanInCandidate
): Promise<NativeWorkflowFanInOutcome> {
  const { definition, run, node, taskId } = candidate
  const fanIn = definition.fanIn
  if (!fanIn) {
    throw new Error('workflow_native_fan_in_definition_missing')
  }
  const task = deps.db.getTask(taskId)
  if (!task) {
    throw new Error('workflow_native_task_missing')
  }
  // Why block instead of throw: the binding row must point at the Task that carries
  // this node's aggregation contract, and a row that points anywhere else would
  // aggregate under another node's identity. Throwing would starve every other run's
  // sweep on one corrupt row; blocking closes this Task's ready window and names it.
  if (task.spec !== fanInTaskSpec(fanIn)) {
    return block(deps.db, taskId, 'workflow_native_fan_in_task_spec_mismatch')
  }
  if (!deps.workflowDataPlane) {
    return block(deps.db, taskId, 'workflow_native_fan_in_data_plane_unavailable')
  }
  try {
    const aggregate = await deps.workflowDataPlane.materializeFanIn({ run, node, definition })
    deps.db.updateTaskStatus(
      taskId,
      'completed',
      JSON.stringify(fanInResult(run, definition, aggregate))
    )
    return { taskId, status: 'completed' }
  } catch (error) {
    return block(deps.db, taskId, `fan_in_materialization_failed:${workflowFailureCode(error)}`)
  }
}

function block(db: OrchestrationDb, taskId: string, reason: string): NativeWorkflowFanInOutcome {
  db.updateTaskStatus(taskId, 'blocked', reason)
  return { taskId, status: 'blocked', reason }
}

/** The shape the native projection reads back off `tasks.result` for a fan-in node. */
type NativeFanInResult = Readonly<{
  resultRefs: ResultRef[]
  artifactRefs: ArtifactRef[]
  valueRefs: ValueRef[]
}>

/**
 * Mirrors `workflow-node-transitions.ts::completeFanInNode` so a fan-in node projects
 * the same references on both execution paths.
 */
function fanInResult(
  run: WorkflowRunRecord,
  definition: WorkflowNodeDefinition,
  aggregate: ValueRef | null
): NativeFanInResult {
  const dependencies = definition.dependsOn
    .map((dependencyId) => run.nodes.find((entry) => entry.nodeId === dependencyId))
    .filter((entry): entry is WorkflowNodeRun => Boolean(entry))
  return {
    resultRefs: uniqueReferences(dependencies.flatMap((entry) => entry.resultRefs ?? [])),
    artifactRefs: uniqueReferences(dependencies.flatMap((entry) => entry.artifactRefs ?? [])),
    // Why: the aggregate is this node's result port. Dependency refs stay reachable
    // through the node's other collections, but must not leak into the aggregate or
    // make a chained fan-in return a mixed array.
    valueRefs: aggregate
      ? [aggregate]
      : uniqueReferences(dependencies.flatMap((entry) => entry.valueRefs ?? []))
  }
}
