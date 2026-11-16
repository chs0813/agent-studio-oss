import { describe, expect, it } from 'vitest'

import { OrchestrationDb } from '../runtime/orchestration/db'
import { NativeWorkflowExecutionAuthority } from './native-workflow-execution-authority'
import { NativeWorkflowExecutionBindingRepository } from './native-workflow-execution-binding-repository'
import { reconcileInterruptedNativeWorkflowRuns } from './native-workflow-restart-reconciliation'

describe('native Workflow restart reconciliation', () => {
  it('fails only Studio-bound non-terminal native Tasks without replaying provider work', () => {
    const db = new OrchestrationDb(':memory:')
    const bindings = new NativeWorkflowExecutionBindingRepository(db)
    const interrupted = createBoundTask(db, bindings, 'interrupted', {
      dispatch: true,
      bound: true
    })
    const completed = createBoundTask(db, bindings, 'completed', { dispatch: true, bound: true })
    db.updateTaskStatus(completed.taskId, 'completed', '{"ok":true}')
    const authority = new NativeWorkflowExecutionAuthority({
      orchestrationDb: db,
      agents: { getManagedAgentInstances: () => [] },
      nativeSessionAdapters: new Map()
    })

    try {
      expect(authority.reconcileInterruptedRuns()).toEqual({
        failedWorkflowRunIds: ['workflow-interrupted'],
        unchangedWorkflowRunIds: ['workflow-completed'],
        uncertainWorkflowRunIds: ['workflow-interrupted'],
        resumableWorkflowRunIds: []
      })
      expect(db.getTask(interrupted.taskId)).toMatchObject({
        status: 'failed',
        result: 'workflow_native_provider_turn_interrupted_by_restart'
      })
      expect(db.getDispatchContext(interrupted.taskId)?.status).toBe('failed')
      expect(db.getTask(completed.taskId)).toMatchObject({
        status: 'completed',
        result: '{"ok":true}'
      })
    } finally {
      db.close()
    }
  })

  it('leaves a node that never opened a provider session untouched', () => {
    const db = new OrchestrationDb(':memory:')
    const bindings = new NativeWorkflowExecutionBindingRepository(db)
    const bound = createBoundTask(db, bindings, 'bound', { dispatch: true, bound: true })
    const unbound = createBoundTask(db, bindings, 'unbound', { dispatch: false, bound: false })
    const authority = new NativeWorkflowExecutionAuthority({
      orchestrationDb: db,
      agents: { getManagedAgentInstances: () => [] },
      nativeSessionAdapters: new Map()
    })

    try {
      expect(authority.reconcileInterruptedRuns()).toEqual({
        failedWorkflowRunIds: ['workflow-bound'],
        unchangedWorkflowRunIds: ['workflow-unbound'],
        uncertainWorkflowRunIds: ['workflow-bound'],
        resumableWorkflowRunIds: ['workflow-unbound']
      })
      expect(db.getTask(bound.taskId)?.status).toBe('failed')
      // Why: an unbound node never dispatched, and a fan-in node never does, so
      // failing either would report a lost provider turn that never existed.
      expect(db.getTask(unbound.taskId)?.status).toBe('ready')
    } finally {
      db.close()
    }
  })

  it('resumes an admitted target that has no dispatch receipt', () => {
    const db = new OrchestrationDb(':memory:')
    const bindings = new NativeWorkflowExecutionBindingRepository(db)
    try {
      const admitted = createBoundTask(db, bindings, 'admitted', { dispatch: false, bound: true })
      const before = db.getTask(admitted.taskId)
      const result = reconcileInterruptedNativeWorkflowRuns(db, bindings)
      expect(result.resumableWorkflowRunIds).toContain('workflow-admitted')
      expect(result.uncertainWorkflowRunIds).toEqual([])
      expect(db.getTask(admitted.taskId)).toEqual(before)
      expect(db.getDispatchContext(admitted.taskId)).toBeUndefined()
    } finally {
      db.close()
    }
  })

  it('fails closed for a dispatched task whose provider execution binding is missing', () => {
    const db = new OrchestrationDb(':memory:')
    const bindings = new NativeWorkflowExecutionBindingRepository(db)
    const ambiguous = createBoundTask(db, bindings, 'ambiguous', {
      dispatch: true,
      bound: false
    })

    try {
      expect(reconcileInterruptedNativeWorkflowRuns(db, bindings)).toEqual({
        failedWorkflowRunIds: ['workflow-ambiguous'],
        unchangedWorkflowRunIds: [],
        uncertainWorkflowRunIds: ['workflow-ambiguous'],
        resumableWorkflowRunIds: []
      })
      expect(db.getTask(ambiguous.taskId)).toMatchObject({
        status: 'failed',
        result: 'workflow_native_provider_turn_interrupted_by_restart'
      })
      expect(db.getDispatchContext(ambiguous.taskId)?.status).toBe('failed')
    } finally {
      db.close()
    }
  })

  it('does not resume a run whose node failed for its own reason', () => {
    const db = new OrchestrationDb(':memory:')
    const bindings = new NativeWorkflowExecutionBindingRepository(db)
    const failed = createBoundTask(db, bindings, 'failed', { dispatch: false, bound: false })
    db.updateTaskStatus(failed.taskId, 'failed', 'provider_indeterminate')
    const authority = new NativeWorkflowExecutionAuthority({
      orchestrationDb: db,
      agents: { getManagedAgentInstances: () => [] },
      nativeSessionAdapters: new Map()
    })

    try {
      // The run has no interrupted node (nothing bound), so it stays `unchanged` — but a
      // failed Task means its failure may be the legitimate end of the run, so nothing may
      // re-drive past it.
      expect(authority.reconcileInterruptedRuns()).toEqual({
        failedWorkflowRunIds: [],
        unchangedWorkflowRunIds: ['workflow-failed'],
        uncertainWorkflowRunIds: [],
        resumableWorkflowRunIds: []
      })
      expect(db.getTask(failed.taskId)?.status).toBe('failed')
    } finally {
      db.close()
    }
  })

  it('reports an interrupted provider turn as uncertain rather than a proven failure', () => {
    const db = new OrchestrationDb(':memory:')
    const bindings = new NativeWorkflowExecutionBindingRepository(db)
    // A Dispatch exists, so the provider turn was admitted and may already have produced output.
    const interrupted = createBoundTask(db, bindings, 'uncertain', { dispatch: true, bound: true })
    const authority = new NativeWorkflowExecutionAuthority({
      orchestrationDb: db,
      agents: { getManagedAgentInstances: () => [] },
      nativeSessionAdapters: new Map()
    })
    try {
      const result = authority.reconcileInterruptedRuns()
      // Why both sets carry the run: the terminal write exists only to release the Dispatch.
      // It is not evidence that nothing was produced, so the honest reading is uncertainty.
      expect(result.failedWorkflowRunIds).toEqual(['workflow-uncertain'])
      expect(result.uncertainWorkflowRunIds).toEqual(['workflow-uncertain'])
      expect(db.getTask(interrupted.taskId)).toMatchObject({ status: 'failed' })
      // Proven failure would have to come from elsewhere; reconciliation never claims it.
      expect(result.uncertainWorkflowRunIds).not.toEqual([])
    } finally {
      db.close()
    }
  })
})

function createBoundTask(
  db: OrchestrationDb,
  bindings: NativeWorkflowExecutionBindingRepository,
  suffix: string,
  options: { dispatch: boolean; bound: boolean }
): { runId: string; taskId: string } {
  const run = db.createRun({
    objective: `Workflow ${suffix}`,
    coordinatorHandle: `studio-${suffix}`,
    coordinatorPaneKey: `studio-${suffix}`
  })
  const task = db.createTask({ runId: run.id, taskTitle: suffix, spec: suffix })
  bindings.insert({
    workflow_run_id: `workflow-${suffix}`,
    correlation_id: `correlation-${suffix}`,
    definition_version: 1,
    execution_plan_hash: `sha256:${'a'.repeat(64)}`,
    definition_json: JSON.stringify({
      schemaVersion: 1,
      workflowId: `workflow-${suffix}`,
      title: suffix,
      nodes: [{ id: 'task', kind: 'task', title: suffix, dependsOn: [] }]
    }),
    native_run_id: run.id,
    created_at: '2026-09-16T05:00:00.000Z',
    nodes: [
      {
        node_id: 'task',
        ordinal: 0,
        native_task_id: task.id,
        execution: options.bound
          ? {
              target_agent_id: 'agent-1',
              provider: 'grok',
              provider_session_id: `session-${suffix}`
            }
          : null
      }
    ]
  })
  if (options.dispatch) {
    db.createDispatchContext({
      taskId: task.id,
      assigneeHandle: `provider:grok:${suffix}`,
      creator: { kind: 'system' },
      maxDepth: 4
    })
  }
  return { runId: run.id, taskId: task.id }
}
