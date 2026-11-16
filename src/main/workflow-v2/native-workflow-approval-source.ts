import { WorkflowDefinitionSchema } from '../../shared/agent-studio/workflow-types'
import type { OrchestrationDb } from '../runtime/orchestration/db'
import type { NativeWorkflowExecutionBinding } from './native-workflow-execution-binding-repository'
import { approvalTaskSpec, findLatestGate } from './native-workflow-approval'

/** Reads the original persisted question and gate, never a current template or renderer report. */
export function readNativeWorkflowApprovalSource(
  db: OrchestrationDb,
  binding: NativeWorkflowExecutionBinding | null,
  nodeId: string
) {
  if (!binding) {
    return null
  }
  const definition = WorkflowDefinitionSchema.parse(JSON.parse(binding.definition_json))
  const node = definition.nodes.find((entry) => entry.id === nodeId && entry.kind === 'approval')
  const bound = binding.nodes.find((entry) => entry.node_id === nodeId)
  if (!node || !bound || !node.approvalPrompt) {
    return null
  }
  const task = db.getTask(bound.native_task_id)
  const gate = findLatestGate(db, bound.native_task_id)
  if (!gate) {
    return null
  }
  if (
    !task ||
    task.spec !== approvalTaskSpec(node.approvalPrompt) ||
    gate.task_id !== task.id ||
    gate.run_id !== binding.native_run_id ||
    gate.question !== node.approvalPrompt
  ) {
    throw new Error('workflow_native_gate_source_unverifiable')
  }
  return {
    gate,
    executionPlanHash: binding.execution_plan_hash,
    correlationId: binding.correlation_id,
    definitionVersion: binding.definition_version,
    workflowId: definition.workflowId,
    expiresInMs: node.approvalExpiresInMs ?? null
  }
}
