import { describe, expect, it } from 'vitest'
import { OrchestrationDb } from './db'
import { Coordinator } from './coordinator'
import { createMockRuntime, runId } from './coordinator-test-runtime'
import { evaluateDagConvergence } from './coordinator-dag-convergence'

/**
 * The dispatch sweep reads every `ready` Task in the database, so a native Workflow run's
 * fan-in and approval Tasks — whose work is aggregation and a human decision, not a worker
 * session — must be left for the executor that owns them rather than handed a terminal.
 */
describe('Coordinator worker-dispatch eligibility', () => {
  it('does not dispatch tasks belonging to the Studio workflow execution owner', async () => {
    const db = new OrchestrationDb(':memory:')
    const runtime = createMockRuntime()
    runtime.terminals = [{ handle: 'term_a', worktreeId: 'wt1', connected: true, writable: true }]
    const nativeRun = db.createRun({
      objective: 'Studio workflow',
      coordinatorHandle: 'studio-workflow:test',
      coordinatorPaneKey: 'studio-workflow:test'
    })
    const nativeTask = db.createTask({ runId: nativeRun.id, spec: 'write a draft' })
    const workerTask = db.createTask({ runId, spec: 'worker task' })
    const coordinator = new Coordinator(db, runtime, {
      spec: 'worker run',
      coordinatorHandle: 'coord',
      pollIntervalMs: 10,
      onLog: () => {}
    })
    const pending = coordinator.run()
    try {
      await new Promise((resolve) => setTimeout(resolve, 80))
      expect(db.getTask(nativeTask.id)?.status).toBe('ready')
      expect(db.getDispatchContext(nativeTask.id)).toBeUndefined()
      expect(db.getDispatchContext(workerTask.id)?.assignee_handle).toBe('term_a')
      db.updateTaskStatus(workerTask.id, 'completed')
      expect(evaluateDagConvergence(db, () => {})).toBe('all-done')
    } finally {
      coordinator.stop()
      await pending
      db.close()
    }
  })

  it('leaves ready tasks whose work is not a worker dispatch for their own executor', async () => {
    const db = new OrchestrationDb(':memory:')
    try {
      const runtime = createMockRuntime()
      runtime.terminals = [{ handle: 'term_a', worktreeId: 'wt1', connected: true, writable: true }]

      const workerTask = db.createTask({ runId, spec: 'implement feature' })
      const fanInTask = db.createTask({ runId, spec: 'fan_in:object:all' })
      const approvalTask = db.createTask({ runId, spec: 'approval:Ship the release?' })

      const logs: string[] = []
      const coordinator = new Coordinator(db, runtime, {
        spec: 'build it',
        coordinatorHandle: 'coord',
        pollIntervalMs: 50,
        onLog: (msg) => logs.push(msg)
      })
      const runPromise = coordinator.run()
      await new Promise((r) => {
        setTimeout(r, 100)
      })

      // The worker-visible task was dispatched; the two workflow Tasks were not.
      expect(db.getDispatchContext(workerTask.id)?.assignee_handle).toBe('term_a')
      for (const task of [fanInTask, approvalTask]) {
        expect(db.getTask(task.id)?.status).toBe('ready')
        expect(db.getDispatchContext(task.id)).toBeUndefined()
      }

      // The skip is named in the coordinator's log, not silent.
      expect(logs.some((msg) => msg.includes('not a worker dispatch'))).toBe(true)

      // Why stop() rather than completing the worker task: convergence reads every Task, and
      // the parked Tasks stay `ready` by design — that residual (a coordinator run never
      // converging while foreign non-dispatchable Tasks are in flight) is registered, not
      // silently fixed here.
      coordinator.stop()
      const result = await runPromise
      expect(result.status).toBe('failed')
    } finally {
      db.close()
    }
  })
})
