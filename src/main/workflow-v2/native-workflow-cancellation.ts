import {
  WorkflowCancelRequestSchema,
  type WorkflowRunRecord
} from '../../shared/agent-studio/workflow-types'
import type { OrchestrationDb } from '../runtime/orchestration/db'
import type { NativeWorkflowExecutionBindingRepository } from './native-workflow-execution-binding-repository'
import type { NativeWorkflowTurnRegistry } from './native-workflow-active-turns'
import { closeNativeApprovalGate } from './native-workflow-approval'
import { projectNativeWorkflowRun } from './native-workflow-run-projection'

export async function cancelNativeWorkflowRun(
  input: unknown,
  context: {
    db: OrchestrationDb
    bindings: NativeWorkflowExecutionBindingRepository
    turns: NativeWorkflowTurnRegistry
  }
): Promise<WorkflowRunRecord> {
  const request = WorkflowCancelRequestSchema.parse(input)
  const binding = context.bindings.get(request.workflowRunId)
  if (!binding) {
    throw new Error('workflow_native_run_not_found')
  }
  // Why: every non-terminal node is a target, so cancellation cannot leave a sibling
  // running after the run is reported cancelled. Terminal nodes are already settled.
  for (const node of binding.nodes) {
    const task = context.db.getTask(node.native_task_id)
    if (!task) {
      throw new Error('workflow_native_task_missing')
    }
    if (task.status === 'completed' || task.status === 'failed') {
      continue
    }
    // Why the node is part of the lookup: a run may hold several turns at once, so a
    // run-scoped lookup would hand this node whichever turn registered last and abort a
    // sibling's session instead of its own.
    const active = context.turns.findTurn(binding.workflow_run_id, node.node_id)
    if (!active) {
      // Why a parked approval node is cancelled cleanly instead of reported unavailable: it
      // never had a provider turn, so nothing was in flight and nothing was lost. Reporting a
      // missing target would be false, and it would also leave the run `failed` rather than
      // `cancelled`, because only a `workflow_native_cancelled*` reason projects as cancelled.
      const parked = closeNativeApprovalGate(
        context.db,
        node.native_task_id,
        `cancelled_by_${request.actorId}`
      )
      // Why `dispatched` keeps the named refusal: a node whose Task is `dispatched` but whose
      // turn is not registered here is the post-restart shape — the provider may still be
      // executing that turn, so settling it as cancelled would claim a terminal this process
      // cannot prove. A `pending`/`ready`/gateless `blocked` node has nothing in flight.
      const turnOutcomeUnknown = task.status === 'dispatched'
      context.db.updateTaskStatus(
        node.native_task_id,
        'failed',
        parked || !turnOutcomeUnknown
          ? `workflow_native_cancelled_by:${request.actorId}`
          : 'workflow_native_cancel_target_unavailable'
      )
      continue
    }
    if (
      node.execution === null ||
      active.binding.agent !== node.execution.provider ||
      active.binding.sessionId !== node.execution.provider_session_id
    ) {
      throw new Error('workflow_native_cancel_identity_conflict')
    }
    context.turns.requestCancellation(binding.workflow_run_id, node.node_id)
    try {
      await active.adapter.abort(active.binding)
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      context.db.updateTaskStatus(
        node.native_task_id,
        'failed',
        `workflow_native_cancel_abort_failed:${reason}`
      )
      continue
    }
    context.db.updateTaskStatus(
      node.native_task_id,
      'failed',
      `workflow_native_cancelled_by:${request.actorId}`
    )
  }
  return projectNativeWorkflowRun(context.db, binding)
}
