import { afterEach, describe, expect, it } from 'vitest'
import { OrchestrationDb } from '../runtime/orchestration/db'
import { taskBusAttemptScopeId } from '../task-bus/task-bus-native-event-refs'
import { readNativeWorkflowCompletionReceipt } from './native-workflow-completion-receipt'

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
  const task = db.createTask({ runId: run.id, taskTitle: 'draft', spec: 'draft', deps: [] })
  const dispatch = db.createDispatchContext({
    taskId: task.id,
    assigneeHandle: 'provider:codex:session',
    creator: { kind: 'system' },
    maxDepth: 4
  })
  const resultRef = {
    schemaVersion: 1,
    kind: 'provider_message',
    refId: 'result',
    scope: { kind: 'task', id: taskBusAttemptScopeId(task.id, run.id, dispatch.id) },
    provider: 'codex',
    sessionId: 'session',
    messageId: 'message',
    ownerAgentId: 'agent'
  }
  const result = { turnId: 'turn', resultRefs: [resultRef], valueRefs: [] }
  db.updateTaskStatus(task.id, 'completed', JSON.stringify(result))
  const identity = {
    taskId: task.id,
    nativeRunId: run.id,
    targetAgentId: 'agent',
    provider: 'codex',
    sessionId: 'session'
  }
  return {
    db,
    task,
    dispatch,
    result,
    identity,
    read: () => readNativeWorkflowCompletionReceipt(db, identity)
  }
}
describe('native workflow completed task receipt', () => {
  it('returns an isolated copy of original turn, dispatch and result', () => {
    const f = fixture()
    const receipt = f.read()!
    expect(receipt).toEqual({
      dispatchId: f.dispatch.id,
      turnId: 'turn',
      resultRef: f.result.resultRefs[0],
      valueRefs: []
    })
    receipt.turnId = 'altered'
    expect(f.read()?.turnId).toBe('turn')
  })
  it.each(['nativeRunId', 'targetAgentId', 'provider', 'sessionId', 'taskId'] as const)(
    'rejects different %s ownership',
    (field) => {
      const f = fixture()
      expect(
        readNativeWorkflowCompletionReceipt(f.db, { ...f.identity, [field]: 'other' })
      ).toBeNull()
    }
  )
  it.each(['{', '{}', '{"turnId":"","resultRefs":[]}', '{"turnId":"turn","resultRefs":[]}'])(
    'rejects missing or malformed terminal receipt %s',
    (result) => {
      const f = fixture()
      f.db.db.prepare('UPDATE tasks SET result = ? WHERE id = ?').run(result, f.task.id)
      expect(f.read()).toBeNull()
    }
  )
  it('rejects duplicated result references', () => {
    const f = fixture()
    f.db.db.prepare('UPDATE tasks SET result = ? WHERE id = ?').run(
      JSON.stringify({
        ...f.result,
        resultRefs: [...f.result.resultRefs, ...f.result.resultRefs]
      }),
      f.task.id
    )
    expect(f.read()).toBeNull()
  })
  it.each(['failed', 'dispatched'] as const)('rejects task status %s', (status) => {
    const f = fixture()
    f.db.db.prepare('UPDATE tasks SET status = ? WHERE id = ?').run(status, f.task.id)
    expect(f.read()).toBeNull()
  })
  it('rejects a nonterminal dispatch and missing dispatch', () => {
    const f = fixture()
    f.db.db
      .prepare("UPDATE dispatch_contexts SET status = 'dispatched' WHERE id = ?")
      .run(f.dispatch.id)
    expect(f.read()).toBeNull()
    f.db.db.prepare('DELETE FROM dispatch_contexts WHERE id = ?').run(f.dispatch.id)
    expect(f.read()).toBeNull()
  })
  it('rejects a result from another attempt even for the same task and session', () => {
    const f = fixture()
    f.result.resultRefs[0]!.scope.id = taskBusAttemptScopeId(
      f.task.id,
      f.identity.nativeRunId,
      'old-dispatch'
    )
    f.db.db
      .prepare('UPDATE tasks SET result = ? WHERE id = ?')
      .run(JSON.stringify(f.result), f.task.id)
    expect(f.read()).toBeNull()
  })
})
