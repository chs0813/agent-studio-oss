import type { TaskBusListResult, TaskBusReadModel } from './task-bus-types'
import type { WorkflowNodeRun, WorkflowRunRecord } from './workflow-types'

export type WorkflowExecutionNodeDetail = Readonly<{
  node: WorkflowNodeRun
  /** A read-only control-plane projection; never contains provider prompt/output text. */
  task: TaskBusReadModel | null
}>

export type WorkflowExecutionDetail = Readonly<{
  schemaVersion: 1
  projection: 'workflow-execution-detail.v1'
  /** The owner of the underlying run; this detail remains read-only in every mode. */
  executionAuthority: 'projection_only' | 'native_orchestration' | 'n8n'
  workflow: WorkflowRunRecord
  nodes: readonly WorkflowExecutionNodeDetail[]
  taskBus: Readonly<{
    enabled: boolean
    source: TaskBusListResult['source']
    deliveryModel: TaskBusListResult['deliveryModel']
    generatedAt: string
  }>
  generatedAt: string
}>

function taskForNode(
  node: WorkflowNodeRun,
  tasks: readonly TaskBusReadModel[]
): TaskBusReadModel | null {
  if (!node.taskId) {
    return null
  }
  return (
    tasks.find(
      (task) => task.taskId === node.taskId && (!node.runId || task.runId === node.runId)
    ) ?? null
  )
}

/**
 * Build the first read-only run-detail contract for the D-phase viewer.
 * Execution ownership remains outside this projection until native receipts are wired.
 */
export function buildWorkflowExecutionDetail(
  workflow: WorkflowRunRecord,
  taskBus: TaskBusListResult,
  now = new Date().toISOString()
): WorkflowExecutionDetail {
  return {
    schemaVersion: 1,
    projection: 'workflow-execution-detail.v1',
    executionAuthority: workflow.executionAuthority ?? 'projection_only',
    workflow,
    nodes: workflow.nodes.map((node) => ({ node, task: taskForNode(node, taskBus.tasks) })),
    taskBus: {
      enabled: taskBus.enabled,
      source: taskBus.source,
      deliveryModel: taskBus.deliveryModel,
      generatedAt: taskBus.generatedAt
    },
    generatedAt: now
  }
}
