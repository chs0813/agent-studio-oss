import type { OrchestrationDb } from '../runtime/orchestration/db'
import { workflowFailureCode } from '../workflow/workflow-data-plane-utils'
import type {
  NativeWorkflowExecutionBinding,
  NativeWorkflowExecutionBindingRepository
} from './native-workflow-execution-binding-repository'

export function notifyNativeWorkflowSettlement(
  workflowRunId: string,
  observer?: (id: string) => void
): void {
  try {
    observer?.(workflowRunId)
  } catch {
    // Observer failures never replay completed provider work.
    console.warn('[workflow] native run settlement observer failed', { workflowRunId })
  }
}

/**
 * Settles a drive fault by failing every node the drive could still have been holding.
 *
 * Why every non-terminal node: a drive that stopped early leaves `ready` Tasks that nothing
 * else will ever pick up, and a run that is silently stuck is worse than one that reports a
 * named failure.
 */
export function failNativeWorkflowDrive(input: {
  db: OrchestrationDb
  binding: NativeWorkflowExecutionBinding
  error: unknown
}): void {
  const reason = `workflow_native_drive_failed:${workflowFailureCode(input.error)}`
  console.error('[workflow] native run drive failed', {
    workflowRunId: input.binding.workflow_run_id,
    error: input.error
  })
  for (const node of input.binding.nodes) {
    const task = input.db.getTask(node.native_task_id)
    if (!task || ['completed', 'failed', 'blocked'].includes(task.status)) {
      continue
    }
    input.db.updateTaskStatus(node.native_task_id, 'failed', reason)
  }
}

/** One run's drive: the node-to-node loop, whose promise *is* that run's completion. */
export type NativeWorkflowDrive = (binding: NativeWorkflowExecutionBinding) => Promise<void>

/**
 * Registers one run's drive and unregisters it when it settles.
 *
 * Why removal belongs to the callee: `run()` awaits `activeExecutions`, so an entry that
 * outlived its own drive would leave a later `run()` waiting on a promise for a run that
 * already finished. Every registration site has to pair the two, so they share this.
 */
export function trackNativeWorkflowDrive(
  activeExecutions: Map<string, Promise<void>>,
  workflowRunId: string,
  drive: Promise<void>
): Promise<void> {
  const execution = drive.finally(() => {
    activeExecutions.delete(workflowRunId)
  })
  activeExecutions.set(workflowRunId, execution)
  return execution
}

/**
 * Re-drives every run restart reconciliation reported resumable.
 *
 * Why the acting half is separate from the classifying half: the rules that decide a run is
 * resumable live with the other reconciliation rules, but acting needs the authority's drive.
 * A run in this set lost no in-flight turn, so the only nodes a fresh drive can pick up are
 * ones that never dispatched and resuming replays no provider side effect. Without this the
 * run would sit with `ready` Tasks that nothing advances.
 */
export function resumeNativeWorkflowRuns(input: {
  bindings: NativeWorkflowExecutionBindingRepository
  resumableWorkflowRunIds: readonly string[]
  activeExecutions: Map<string, Promise<void>>
  drive: NativeWorkflowDrive
}): void {
  for (const workflowRunId of input.resumableWorkflowRunIds) {
    if (input.activeExecutions.has(workflowRunId)) {
      continue
    }
    const binding = input.bindings.get(workflowRunId)
    if (!binding) {
      continue
    }
    trackNativeWorkflowDrive(input.activeExecutions, workflowRunId, input.drive(binding))
  }
}
