import type { OrchestrationDb } from './db'
import type { TaskRow } from './types'

export function isWorkerCoordinatorTask(
  db: OrchestrationDb,
  task: Pick<TaskRow, 'run_id'>
): boolean {
  const run = db.getRun(task.run_id)
  // Studio persists this owner when creating a run; a prompt prefix is not execution ownership.
  return ![run?.coordinator_handle, run?.coordinator_pane_key].some((owner) =>
    owner?.startsWith('studio-workflow:')
  )
}

/**
 * Specs whose Task's work is not a worker dispatch.
 *
 * Why this lives in the orchestration layer: the coordinator's dispatch sweep reads every
 * `ready` Task in the database, and these prefixes mark Tasks whose work happens in-process
 * rather than on a worker terminal — a `fan_in:` Task's work is data-plane aggregation, an
 * `approval:` Task's work is a human decision on a decision gate. Handing either to a worker
 * would fabricate a session for work that has none and strand the run that owns the Task.
 */
const NON_WORKER_DISPATCHABLE_SPEC_PREFIXES = ['fan_in:', 'approval:'] as const

export function isWorkerDispatchableSpec(spec: string): boolean {
  return !NON_WORKER_DISPATCHABLE_SPEC_PREFIXES.some((prefix) => spec.startsWith(prefix))
}
