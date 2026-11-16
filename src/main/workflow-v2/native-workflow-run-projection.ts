import type {
  ArtifactRef,
  ResultRef,
  ValueRef
} from '../../shared/agent-studio/collaboration-kernel-types'
import {
  WorkflowDefinitionSchema,
  WorkflowRunRecordSchema,
  type WorkflowNodeRun,
  type WorkflowNodeStatus,
  type WorkflowRunRecord,
  type WorkflowRunStatus
} from '../../shared/agent-studio/workflow-types'
import type { OrchestrationDb, TaskRow } from '../runtime/orchestration/db'
import { projectNativeApprovalNodeState } from './native-workflow-approval'
import type { NativeWorkflowExecutionBinding } from './native-workflow-execution-binding-repository'

type NativeResult = {
  /** Absent for a fan-in task: its work is aggregation, so there is no provider turn. */
  turnId?: string
  resultRefs?: ResultRef[]
  artifactRefs?: ArtifactRef[]
  /** Older native terminal rows predate structured output materialization. */
  valueRefs?: ValueRef[]
}

/**
 * One node's native task. A `fan_in` node owns one too: its work is aggregation rather
 * than dispatch, so it is never dispatched but still gates its consumers.
 */
export type NativeWorkflowNodeTask = Readonly<{ nodeId: string; taskId: string }>

export type NativeWorkflowRunProjectionInput = Readonly<{
  workflowRunId: string
  correlationId: string
  definitionVersion: number
  executionPlanHash: string
  /** Persisted definition JSON; parsed and validated here, never trusted. */
  definition: unknown
  nodes: readonly NativeWorkflowNodeTask[]
}>

export function projectNativeWorkflowRun(
  db: OrchestrationDb,
  binding: NativeWorkflowExecutionBinding
): WorkflowRunRecord {
  return projectNativeWorkflowNodeRuns(db, {
    workflowRunId: binding.workflow_run_id,
    correlationId: binding.correlation_id,
    definitionVersion: binding.definition_version,
    executionPlanHash: binding.execution_plan_hash,
    definition: JSON.parse(binding.definition_json),
    nodes: binding.nodes.map((node) => ({ nodeId: node.node_id, taskId: node.native_task_id }))
  })
}

/**
 * Projects every materialized node of one native run. The caller owns the node↔task
 * mapping because only whoever created the tasks knows it; this function never guesses.
 */
export function projectNativeWorkflowNodeRuns(
  db: OrchestrationDb,
  input: NativeWorkflowRunProjectionInput
): WorkflowRunRecord {
  const definition = WorkflowDefinitionSchema.parse(input.definition)
  const kindByNodeId = new Map(definition.nodes.map((node) => [node.id, node.kind]))
  const nodes = input.nodes.map((entry): WorkflowNodeRun => {
    const kind = kindByNodeId.get(entry.nodeId)
    if (!kind) {
      throw new Error('workflow_native_run_node_not_in_definition')
    }
    const task = db.getTask(entry.taskId)
    if (!task) {
      throw new Error('workflow_native_task_missing')
    }
    return projectNode(db, entry.nodeId, kind, task)
  })
  if (nodes.length === 0) {
    throw new Error('workflow_native_run_nodes_missing')
  }
  return WorkflowRunRecordSchema.parse({
    schemaVersion: 1,
    workflowRunId: input.workflowRunId,
    correlationId: input.correlationId,
    definitionVersion: input.definitionVersion,
    executionPlanHash: input.executionPlanHash,
    executionAuthority: 'native_orchestration',
    status: overallStatus(nodes.map((node) => node.status)),
    definition,
    nodes,
    updatedAt: nodes.reduce<string>(
      (latest, node) => (node.updatedAt > latest ? node.updatedAt : latest),
      ''
    )
  })
}

function projectNode(
  db: OrchestrationDb,
  nodeId: string,
  kind: WorkflowNodeRun['kind'],
  task: TaskRow
): WorkflowNodeRun {
  // Why the approval state is read before the status: an approval node's Task is `blocked`
  // while it waits, and `blocked` also means a fan-in failure — only the gate tells them apart.
  const approval = kind === 'approval' ? projectNativeApprovalNodeState(db, task) : null
  const status = approval?.waiting ? 'waiting_approval' : projectStatus(task)
  const result = parseNativeResult(task)
  const attempts = (
    db.db
      .prepare('SELECT COUNT(*) AS count FROM dispatch_contexts WHERE task_id = ?')
      .get(task.id) as { count: number }
  ).count
  const dispatch = db.getDispatchContext(task.id)
  return {
    nodeId,
    kind,
    status,
    attempts,
    taskId: task.id,
    runId: task.run_id,
    ...(dispatch?.run_id === task.run_id ? { dispatchId: dispatch.id } : {}),
    ...(approval?.approvalId ? { approvalId: approval.approvalId } : {}),
    ...(approval?.approvedBy ? { approvedBy: approval.approvedBy } : {}),
    ...(approval?.approvedAt ? { approvedAt: approval.approvedAt } : {}),
    ...(result?.resultRefs?.length ? { resultRefs: result.resultRefs } : {}),
    ...(result?.artifactRefs?.length ? { artifactRefs: result.artifactRefs } : {}),
    ...(result?.valueRefs?.length ? { valueRefs: result.valueRefs } : {}),
    // Why: `blocked` is terminal for the node's own dispatch, so its stored reason is
    // the only record of why. Legacy persists `failureReason` for blocked nodes too
    // (`workflow-node-transitions.ts`), and the native fan-in path writes one there.
    ...(task.result && (status === 'failed' || status === 'blocked')
      ? { failureReason: task.result.slice(0, 240) }
      : {}),
    updatedAt: sqliteTimestampToIso(task.completed_at ?? task.created_at)
  }
}

/**
 * Failure propagates: a run with any failed node is failed even while siblings still
 * run, because no node downstream of a failed dependency can ever become ready.
 * For a single node this reduces to that node's own status.
 *
 * Why `blocked` outranks `waiting_approval`: a blocked node is a fan-in that could not
 * materialize, which needs a person to diagnose, while an approval node is only waiting for a
 * decision. This matches the legacy order in `deriveRunStatus`.
 */
function overallStatus(statuses: readonly WorkflowNodeStatus[]): WorkflowRunStatus {
  if (statuses.includes('failed')) {
    return 'failed'
  }
  if (statuses.includes('blocked')) {
    return 'blocked'
  }
  if (statuses.includes('cancelled')) {
    return 'cancelled'
  }
  if (statuses.includes('running')) {
    return 'running'
  }
  if (statuses.includes('waiting_approval')) {
    return 'waiting_approval'
  }
  return statuses.every((status) => status === 'completed') ? 'completed' : 'queued'
}

function projectStatus(task: TaskRow): WorkflowNodeStatus {
  if (task.status === 'failed' && task.result?.startsWith('workflow_native_cancelled')) {
    return 'cancelled'
  }
  if (task.status === 'completed' || task.status === 'failed' || task.status === 'blocked') {
    return task.status
  }
  return task.status === 'dispatched' ? 'running' : 'queued'
}

function parseNativeResult(task: TaskRow): NativeResult | null {
  if (task.status !== 'completed' || !task.result) {
    return null
  }
  return JSON.parse(task.result) as NativeResult
}

function sqliteTimestampToIso(value: string): string {
  if (value.includes('T')) {
    return new Date(value).toISOString()
  }
  return new Date(`${value.replace(' ', 'T')}Z`).toISOString()
}
