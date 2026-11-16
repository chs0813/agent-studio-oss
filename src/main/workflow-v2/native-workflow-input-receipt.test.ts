import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { nativeFixture } from '../workflow/workflow-review-intent-native.fixture'
import { OrchestrationDb } from '../runtime/orchestration/db'
import { taskBusAttemptScopeId } from '../task-bus/task-bus-native-event-refs'
import { workflowPromptHash } from '../workflow/workflow-prompt-evidence'
import { NativeWorkflowExecutionBindingRepository } from './native-workflow-execution-binding-repository'

const databases: OrchestrationDb[] = []
afterEach(() => {
  for (const db of databases.splice(0)) {
    db.close()
  }
})

function fixture() {
  const db = new OrchestrationDb(':memory:')
  databases.push(db)
  const run = db.createRun({
    objective: 'review',
    coordinatorHandle: 'coordinator',
    coordinatorPaneKey: 'coordinator'
  })
  const task = db.createTask({ runId: run.id, taskTitle: 'reviewer', spec: 'reviewer', deps: [] })
  const dispatch = db.createDispatchContext({
    taskId: task.id,
    assigneeHandle: 'provider:grok:reviewer-session',
    creator: { kind: 'system' },
    maxDepth: 4
  })
  const resultRef = {
    schemaVersion: 1 as const,
    kind: 'provider_message' as const,
    refId: 'result',
    scope: { kind: 'task' as const, id: taskBusAttemptScopeId(task.id, run.id, dispatch.id) },
    provider: 'grok',
    sessionId: 'reviewer-session',
    messageId: 'message',
    ownerAgentId: 'reviewer'
  }
  const valueRef = {
    schemaVersion: 1 as const,
    kind: 'inline_json' as const,
    refId: 'value',
    scope: { kind: 'workflow' as const, id: 'workflow-run' },
    schemaId: 'workflow.output.executor',
    value: { title: 'draft' }
  }
  const inputReceipt = {
    schemaVersion: 1 as const,
    workflowRunId: 'workflow-run',
    nodeId: 'reviewer',
    taskId: task.id,
    dispatchId: dispatch.id,
    targetAgentId: 'reviewer',
    provider: 'grok',
    sessionId: 'reviewer-session',
    promptSha256: workflowPromptHash('Review {"title":"draft"}'),
    inputs: [
      {
        bindingName: 'draft',
        sourceNodeId: 'executor',
        sourceTaskId: 'source-task',
        sourceDispatchId: 'source-dispatch',
        resultRefId: 'source-result',
        valueRefId: valueRef.refId,
        contentSha256: workflowPromptHash('{"title":"draft"}', 'value')
      }
    ]
  }
  const result = { turnId: 'turn', resultRefs: [resultRef], valueRefs: [valueRef], inputReceipt }
  db.updateTaskStatus(task.id, 'completed', JSON.stringify(result))
  const identity = {
    workflowRunId: 'workflow-run',
    nodeId: 'reviewer',
    taskId: task.id,
    nativeRunId: run.id,
    targetAgentId: 'reviewer',
    provider: 'grok',
    sessionId: 'reviewer-session'
  }
  const bindings = new NativeWorkflowExecutionBindingRepository(db)
  bindings.insert({
    workflow_run_id: identity.workflowRunId,
    correlation_id: 'correlation',
    definition_version: 1,
    execution_plan_hash: 'plan-hash',
    definition_json: '{}',
    native_run_id: run.id,
    created_at: new Date().toISOString(),
    nodes: [
      {
        node_id: identity.nodeId,
        ordinal: 0,
        native_task_id: task.id,
        execution: {
          target_agent_id: identity.targetAgentId,
          provider: identity.provider,
          provider_session_id: identity.sessionId
        }
      }
    ]
  })
  return {
    db,
    task,
    result,
    inputReceipt,
    identity,
    read: () => bindings.getNodeIdentity(identity.workflowRunId, identity.nodeId)?.completion
  }
}

describe('native workflow input receipt validation', () => {
  it('reads the exact completed input receipt after file-backed close and reopen without sending', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'workflow-input-receipt-'))
    let openDb: OrchestrationDb | undefined
    try {
      const path = join(directory, 'orchestration.sqlite')
      const { f, db, provider, authority, dispatcher } = nativeFixture(undefined, path)
      openDb = db
      dispatcher.prepare(f.intent)
      const dispatched = await dispatcher.dispatch(f.call)
      await vi.waitFor(
        () => {
          expect(authority.get(dispatched.workflowRunId)?.status).toBe('completed')
        },
        { timeout: 2000 }
      )
      const original = authority.getNodeExecutionIdentity(dispatched.workflowRunId, 'reviewer')
        ?.completion?.inputReceipt
      expect(original).toBeDefined()
      expect(provider.sends).toHaveLength(2)
      const sends = structuredClone(provider.sends)
      db.close()
      openDb = undefined
      const reopened = new OrchestrationDb(path)
      openDb = reopened
      const identity = new NativeWorkflowExecutionBindingRepository(reopened).getNodeIdentity(
        dispatched.workflowRunId,
        'reviewer'
      )
      expect(identity?.completion?.inputReceipt).toEqual(original)
      expect(provider.sends).toEqual(sends)
    } finally {
      openDb?.close()
      rmSync(directory, { recursive: true, force: true })
    }
  })

  it('returns the persisted exact consumer input receipt', () => {
    const f = fixture()
    expect(f.read()?.inputReceipt).toEqual(f.inputReceipt)
  })

  it.each([
    'workflowRunId',
    'nodeId',
    'taskId',
    'dispatchId',
    'targetAgentId',
    'provider',
    'sessionId'
  ] as const)('rejects persisted receipt with mismatched consumer %s', (field) => {
    const f = fixture()
    const mutated = { ...f.result, inputReceipt: { ...f.inputReceipt, [field]: 'wrong' } }
    f.db.db
      .prepare('UPDATE tasks SET result = ? WHERE id = ?')
      .run(JSON.stringify(mutated), f.task.id)
    expect(f.read()).toBeNull()
  })

  it('keeps legacy completion readable but exposes no fabricated input receipt', () => {
    const f = fixture()
    const { inputReceipt: _inputReceipt, ...legacy } = f.result
    f.db.db
      .prepare('UPDATE tasks SET result = ? WHERE id = ?')
      .run(JSON.stringify(legacy), f.task.id)
    expect(f.read()).toMatchObject({ dispatchId: expect.any(String), turnId: 'turn' })
    expect(f.read()?.inputReceipt).toBeUndefined()
  })

  it('rejects malformed persisted input receipt', () => {
    const f = fixture()
    const mutated = { ...f.result, inputReceipt: { ...f.inputReceipt, promptSha256: 'not-a-hash' } }
    f.db.db
      .prepare('UPDATE tasks SET result = ? WHERE id = ?')
      .run(JSON.stringify(mutated), f.task.id)
    expect(f.read()).toBeNull()
  })
})
