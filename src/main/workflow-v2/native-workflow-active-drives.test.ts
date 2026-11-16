import { describe, expect, it, vi } from 'vitest'
import { OrchestrationDb } from '../runtime/orchestration/db'
import {
  NativeWorkflowExecutionBindingRepository,
  type NativeWorkflowExecutionBinding
} from './native-workflow-execution-binding-repository'
import {
  failNativeWorkflowDrive,
  resumeNativeWorkflowRuns,
  trackNativeWorkflowDrive
} from './native-workflow-active-drives'

const RUN_ID = 'workflow-active-drives'
const NOW = new Date(0).toISOString()

function binding(
  repository: NativeWorkflowExecutionBindingRepository,
  workflowRunId: string,
  nodes: readonly string[]
): NativeWorkflowExecutionBinding {
  return repository.insert({
    workflow_run_id: workflowRunId,
    correlation_id: workflowRunId,
    definition_version: 1,
    execution_plan_hash: 'plan-active-drives',
    definition_json: '{}',
    native_run_id: `native-${workflowRunId}`,
    created_at: NOW,
    nodes: nodes.map((native_task_id, ordinal) => ({
      node_id: `node-${ordinal}`,
      ordinal,
      native_task_id,
      execution: null
    }))
  })
}

function createDbWithRun(): { db: OrchestrationDb; runId: string } {
  const db = new OrchestrationDb(':memory:')
  const run = db.createRun({
    objective: 'active drives',
    coordinatorHandle: 'coord',
    coordinatorPaneKey: 'coord'
  })
  return { db, runId: run.id }
}

/**
 * The extraction that moved a drive's fault handling out of the authority, so it needs its own
 * proof: `drive()` is private and never awaited by production callers, which is exactly why an
 * unproven fault path goes unnoticed — nothing observes it except the run's final projection.
 */
describe('failNativeWorkflowDrive', () => {
  it('fails every node that could still be holding work, and spares settled ones', () => {
    const { db, runId } = createDbWithRun()
    try {
      const ready = db.createTask({ runId, spec: 'ready' })
      const dispatched = db.createTask({ runId, spec: 'dispatched' })
      const completed = db.createTask({ runId, spec: 'completed' })
      const failed = db.createTask({ runId, spec: 'failed' })
      const blocked = db.createTask({ runId, spec: 'blocked' })
      db.updateTaskStatus(ready.id, 'ready')
      // Why a real Dispatch: a Task only reaches `dispatched` through an active dispatch, and
      // that transition is guarded — hand-setting the status is exactly the fixture drift this
      // run of the test caught.
      db.createDispatchContext({
        taskId: dispatched.id,
        assigneeHandle: 'provider:grok:session-active-drives',
        creator: { kind: 'system' },
        maxDepth: 4
      })
      db.updateTaskStatus(completed.id, 'completed')
      db.updateTaskStatus(failed.id, 'failed', 'workflow_native_drive_failed:earlier')
      db.updateTaskStatus(blocked.id, 'blocked', 'fan_in_materialization_failed:gate')

      const repository = new NativeWorkflowExecutionBindingRepository(db)
      const bound = binding(repository, RUN_ID, [
        ready.id,
        dispatched.id,
        completed.id,
        failed.id,
        blocked.id
      ])
      const logged = vi.spyOn(console, 'error').mockImplementation(() => {})

      failNativeWorkflowDrive({ db, binding: bound, error: new Error('provider unreachable') })

      // Why these two fail: a drive that stopped early leaves them with nothing that will ever
      // pick them up, and a silently stuck run is worse than one that reports a named failure.
      expect(db.getTask(ready.id)?.status).toBe('failed')
      expect(db.getTask(dispatched.id)?.status).toBe('failed')
      // Why the settled ones are untouched: `completed` is the run's result and a `failed` node
      // already carries the reason it ended — overwriting either destroys evidence.
      expect(db.getTask(completed.id)?.status).toBe('completed')
      expect(db.getTask(failed.id)?.result).toBe('workflow_native_drive_failed:earlier')
      expect(db.getTask(blocked.id)?.status).toBe('blocked')
      expect(db.getTask(blocked.id)?.result).toBe('fan_in_materialization_failed:gate')

      // Why the log is asserted: a drive fault is invisible to the caller (`start()` never awaits
      // it), so the log line is the only place an operator learns the run stopped because of it.
      expect(logged).toHaveBeenCalledWith(
        '[workflow] native run drive failed',
        expect.objectContaining({ workflowRunId: RUN_ID })
      )
    } finally {
      db.close()
    }
  })

  it('names the fault with the drive failure code, not the raw error text', () => {
    const { db, runId } = createDbWithRun()
    try {
      const task = db.createTask({ runId, spec: 'ready' })
      db.updateTaskStatus(task.id, 'ready')
      const repository = new NativeWorkflowExecutionBindingRepository(db)
      vi.spyOn(console, 'error').mockImplementation(() => {})

      failNativeWorkflowDrive({
        db,
        binding: binding(repository, RUN_ID, [task.id]),
        error: new Error('boom! spaces and punctuation @#$%')
      })

      const result = db.getTask(task.id)?.result ?? ''
      expect(result.startsWith('workflow_native_drive_failed:')).toBe(true)
      // The tail is the cleaned code, not the message: spaces and symbols collapse to `_`.
      expect(result).not.toContain(' ')
      expect(result).toContain('boom')
    } finally {
      db.close()
    }
  })
})

describe('trackNativeWorkflowDrive', () => {
  it('unregisters the entry once the drive settles, whichever way it ends', async () => {
    const activeExecutions = new Map<string, Promise<void>>()
    const settled = trackNativeWorkflowDrive(activeExecutions, RUN_ID, Promise.resolve())
    expect(activeExecutions.has(RUN_ID)).toBe(true)
    await settled
    expect(activeExecutions.has(RUN_ID)).toBe(false)
  })

  it('keeps a failing drive observable instead of swallowing it', async () => {
    const activeExecutions = new Map<string, Promise<void>>()
    const tracked = trackNativeWorkflowDrive(
      activeExecutions,
      RUN_ID,
      Promise.reject(new Error('drive exploded'))
    )
    await expect(tracked).rejects.toThrow('drive exploded')
    // Why removal still has to happen: an entry that outlived its drive leaves a later `run()`
    // awaiting a run that already finished.
    expect(activeExecutions.has(RUN_ID)).toBe(false)
  })
})

describe('resumeNativeWorkflowRuns', () => {
  it('drives only the resumable runs, and never one that is already in flight', async () => {
    const { db, runId } = createDbWithRun()
    try {
      const repository = new NativeWorkflowExecutionBindingRepository(db)
      // Why each binding gets a real Task: the repository refuses an empty node list, because
      // a binding without a node↔task map would persist a run nothing could ever drive.
      const taskOf = (name: string) => db.createTask({ runId, spec: name }).id
      binding(repository, 'lost-to-restart', [taskOf('lost')])
      binding(repository, 'in-flight', [taskOf('flight')])
      // 'absent' deliberately has no binding row: it is the id a reconciliation result can carry
      // for a run this process no longer holds, and driving it would throw instead of skipping.

      const driven: string[] = []
      const activeExecutions = new Map<string, Promise<void>>()
      // Why a never-settling drive for the in-flight run: the whole point is that a run already
      // executing must not get a second one, and a settled promise would let the loop proceed.
      const drive = async (target: NativeWorkflowExecutionBinding) => {
        driven.push(target.workflow_run_id)
        if (target.workflow_run_id === 'in-flight') {
          return new Promise<void>(() => {})
        }
      }

      activeExecutions.set('in-flight', Promise.resolve())
      resumeNativeWorkflowRuns({
        bindings: repository,
        resumableWorkflowRunIds: ['lost-to-restart', 'in-flight', 'absent'],
        activeExecutions,
        drive
      })

      expect(driven).toEqual(['lost-to-restart'])
      expect(activeExecutions.get('lost-to-restart')).toBeInstanceOf(Promise)
    } finally {
      db.close()
    }
  })
})
