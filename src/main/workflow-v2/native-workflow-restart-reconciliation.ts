import type { OrchestrationDb } from '../runtime/orchestration/db'
import type {
  NativeWorkflowExecutionBindingRepository,
  NativeWorkflowExecutionNodeBinding
} from './native-workflow-execution-binding-repository'

export type NativeWorkflowRestartReconciliation = Readonly<{
  /**
   * Runs whose interrupted Task was written terminally as `failed`.
   *
   * Why the write is terminal even though nothing is proven: `updateTaskStatus` refuses a
   * non-terminal status while an active Dispatch exists, so `failed` is the only legal write that
   * releases the Dispatch `dispatched` left behind. It is not a claim that the provider failed.
   */
  failedWorkflowRunIds: string[]
  /**
   * Runs with a provider turn that may already have produced output whose receipt can never be
   * reconstructed after a restart.
   *
   * Why this is separate from `failedWorkflowRunIds`: restart reconciliation never establishes a
   * definite failure. Before this set existed, an operator could not tell "the provider certainly
   * failed" from "the provider may have produced an artifact we can no longer see", and A08 requires
   * the second case to be confirmed or explicitly left for human verification. Membership here means
   * exactly that: do not blind-retry, and do not report success.
   */
  uncertainWorkflowRunIds: string[]
  unchangedWorkflowRunIds: string[]
  /**
   * Runs that lost no in-flight turn and failed no Task but still hold non-terminal work.
   * Before X1 this set was unreachable — admission kept every bound run to a single node —
   * so it collapsed into `unchanged`; a multi-node run that died between turns lands here,
   * and nothing else would ever advance it.
   */
  resumableWorkflowRunIds: string[]
}>

/** Fail closed after process restart; an in-flight provider receipt cannot be reconstructed or replayed safely. */
export function reconcileInterruptedNativeWorkflowRuns(
  db: OrchestrationDb,
  bindings: NativeWorkflowExecutionBindingRepository
): NativeWorkflowRestartReconciliation {
  const failedWorkflowRunIds: string[] = []
  const uncertainWorkflowRunIds: string[] = []
  const unchangedWorkflowRunIds: string[] = []
  const resumableWorkflowRunIds: string[] = []
  for (const binding of bindings.list()) {
    const interrupted = binding.nodes.filter((node) => isInterrupted(db, node))
    // Why: a run is reconciled once, no matter how many of its nodes were in flight.
    if (interrupted.length === 0) {
      unchangedWorkflowRunIds.push(binding.workflow_run_id)
      // Why both facts are required: a failed Task must not be resumed past (its failure may
      // be the legitimate end of the run), and a run with no non-terminal Tasks is already
      // settled. What remains is exactly "work exists and nothing lost" — safe to re-drive,
      // because the only nodes a drive can pick up are ones that never dispatched.
      const hasFailed = binding.nodes.some(
        (node) => db.getTask(node.native_task_id)?.status === 'failed'
      )
      const hasOpenWork = binding.nodes.some((node) => {
        const status = db.getTask(node.native_task_id)?.status
        return status !== undefined && status !== 'completed' && status !== 'failed'
      })
      if (!hasFailed && hasOpenWork) {
        resumableWorkflowRunIds.push(binding.workflow_run_id)
      }
      continue
    }
    for (const node of interrupted) {
      db.updateTaskStatus(
        node.native_task_id,
        'failed',
        'workflow_native_provider_turn_interrupted_by_restart'
      )
    }
    failedWorkflowRunIds.push(binding.workflow_run_id)
    // Every interrupted node reached here because a provider turn may have started; none of them
    // can be shown to have produced nothing, so all of them are uncertain by construction.
    uncertainWorkflowRunIds.push(binding.workflow_run_id)
  }
  return {
    failedWorkflowRunIds,
    uncertainWorkflowRunIds,
    unchangedWorkflowRunIds,
    resumableWorkflowRunIds
  }
}

function isInterrupted(db: OrchestrationDb, node: NativeWorkflowExecutionNodeBinding): boolean {
  const task = db.getTask(node.native_task_id)
  if (!task) {
    return false
  }
  // Why a durable `dispatched` status is sufficient: a provider turn may have started
  // even if the execution binding is missing, stale or written by an older host version.
  // Never resume that state as though no side effect occurred.
  if (task.status === 'dispatched') {
    return true
  }
  // Admission pins identity before dispatch; only a dispatch receipt proves a turn may have begun.
  if (node.execution === null || !db.getDispatchContext(node.native_task_id)) {
    return false
  }
  return task.status !== 'completed' && task.status !== 'failed'
}
