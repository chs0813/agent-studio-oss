import { describe, expect, it, vi } from 'vitest'
import { createHash } from 'node:crypto'
import { nativeFixture } from './workflow-review-intent-native.fixture'

describe('review intent dispatch with original native owner', () => {
  it.each(['session', 'provider'] as const)(
    'rejects reviewer %s mutation while executor runs without fabricated completion',
    async (mutation) => {
      const ctx = nativeFixture((binding, fixture) => {
        if (binding.managedAgentId === 'executor') {
          const run = ctx.authority.list()[0]!
          expect(
            ctx.authority.getNodeExecutionIdentity(run.workflowRunId, 'reviewer')
          ).toMatchObject({
            provider: 'grok',
            sessionId: 'reviewer-session',
            completion: null
          })
          const reviewer = fixture.agents[2]!
          if (mutation === 'session') {
            reviewer.providerSession = { key: 'conversation_id', id: 'executor-session' }
          } else {
            reviewer.system = 'codex'
            reviewer.providerSession = { key: 'session_id', id: 'reviewer-session' }
          }
        }
      })
      const { f, db, provider, authority, dispatcher } = ctx
      try {
        dispatcher.prepare(f.intent)
        const dispatched = await dispatcher.dispatch(f.call)
        await vi.waitFor(() => {
          expect(authority.get(dispatched.workflowRunId)?.status).toBe('failed')
        })
        const run = authority.get(dispatched.workflowRunId)!
        const reviewer = run.nodes.find((node) => node.nodeId === 'reviewer')!
        expect(reviewer.status).toBe('failed')
        expect(db.getTask(reviewer.taskId!)?.status).toBe('failed')
        expect(authority.getNodeExecutionIdentity(run.workflowRunId, 'reviewer')).toMatchObject({
          provider: 'grok',
          sessionId: 'reviewer-session',
          completion: null
        })
        expect(provider.sends.map((send) => send.binding.managedAgentId)).toEqual(['executor'])
        expect(await dispatcher.dispatch(f.call)).toEqual({ ...dispatched, replayed: true })
        expect(provider.sends).toHaveLength(1)
      } finally {
        db.close()
      }
    }
  )

  it('rejects target mutation between admission and prepared start before native writes', async () => {
    const { f, db, provider, authority, dispatcher } = nativeFixture()
    const startPrepared = authority.startPrepared.bind(authority)
    vi.spyOn(authority, 'startPrepared').mockImplementation(async (...args) => {
      await Promise.resolve()
      f.agents[2]!.providerSession = { key: 'conversation_id', id: 'executor-session' }
      return startPrepared(...args)
    })
    const originalRuns = db.db.prepare('SELECT * FROM runs').all()
    const originalTasks = db.db.prepare('SELECT * FROM tasks').all()
    try {
      dispatcher.prepare(f.intent)
      await expect(dispatcher.dispatch(f.call)).rejects.toThrow(
        'room_review_round_reconcile_required'
      )
      expect(f.kernel.getWorkflowReviewIntent('intent')?.status).toBe('uncertain')
      expect(authority.list()).toEqual([])
      expect(db.db.prepare('SELECT * FROM runs').all()).toEqual(originalRuns)
      expect(db.db.prepare('SELECT * FROM tasks').all()).toEqual(originalTasks)
      expect(provider.sends).toHaveLength(0)
      await expect(dispatcher.dispatch(f.call)).rejects.toThrow(
        'room_review_round_reconcile_required'
      )
      expect(authority.startPrepared).toHaveBeenCalledTimes(1)
      expect(provider.sends).toHaveLength(0)
    } finally {
      db.close()
    }
  })
  it('persists two completion receipts and passes exact structured draft to reviewer once', async () => {
    const { f, db, provider, authority, dispatcher } = nativeFixture()
    try {
      dispatcher.prepare(f.intent)
      const dispatched = await dispatcher.dispatch(f.call)
      await vi.waitFor(() => {
        expect(authority.get(dispatched.workflowRunId)?.status).toBe('completed')
      })
      const run = authority.get(dispatched.workflowRunId)!
      expect(provider.sends).toHaveLength(2)
      expect(provider.sends[1]!.prompt).toBe(`Review ${JSON.stringify(provider.draft)}`)
      expect(provider.sends.map((send) => send.binding.managedAgentId)).toEqual([
        'executor',
        'reviewer'
      ])
      expect(new Set(provider.sends.map((send) => send.binding.sessionId)).size).toBe(2)
      const executor = run.nodes.find((node) => node.nodeId === 'executor')!
      const reviewer = run.nodes.find((node) => node.nodeId === 'reviewer')!
      for (const node of run.nodes) {
        const identity = authority.getNodeExecutionIdentity(run.workflowRunId, node.nodeId)!
        expect(db.getTask(node.taskId!)?.status).toBe('completed')
        expect(db.getDispatchContext(node.taskId!)?.status).toBe('completed')
        expect(identity.completion).toMatchObject({
          dispatchId: node.dispatchId,
          turnId: expect.stringMatching(/^simulated-turn-/)
        })
        expect(identity.completion?.resultRef).toEqual(node.resultRefs![0])
        expect(identity.completion?.valueRefs).toEqual(node.valueRefs)
        expect(f.kernel.getReference(node.valueRefs![0]!.refId)).toEqual(node.valueRefs![0])
      }
      // The executor now carries a round-scoped input binding, so it has a transport receipt of
      // its own. Its value is supplied from outside the run, so no `node_output` input is
      // certified — the receipt proves the submitted prompt bytes, not a producer inside the run.
      expect(
        authority.getNodeExecutionIdentity(run.workflowRunId, 'executor')?.completion?.inputReceipt
      ).toMatchObject({ nodeId: 'executor', inputs: [] })
      const inputReceipt = authority.getNodeExecutionIdentity(run.workflowRunId, 'reviewer')
        ?.completion?.inputReceipt
      expect(inputReceipt).toEqual({
        schemaVersion: 1,
        workflowRunId: run.workflowRunId,
        nodeId: 'reviewer',
        taskId: reviewer.taskId,
        dispatchId: reviewer.dispatchId,
        targetAgentId: 'reviewer',
        provider: 'grok',
        sessionId: 'reviewer-session',
        promptSha256: `sha256:${createHash('sha256').update('studio-workflow-input:v1:prompt\0').update(provider.sends[1]!.prompt).digest('hex')}`,
        inputs: [
          {
            bindingName: 'draft',
            sourceNodeId: 'executor',
            sourceTaskId: executor.taskId,
            sourceDispatchId: executor.dispatchId,
            resultRefId: executor.resultRefs?.[0]?.refId,
            valueRefId: executor.valueRefs?.[0]?.refId,
            contentSha256: `sha256:${createHash('sha256').update('studio-workflow-input:v1:value\0').update(JSON.stringify(provider.draft)).digest('hex')}`
          }
        ]
      })
      const executorValue = run.nodes[0]!.valueRefs![0]!
      expect(executorValue.kind).toBe('inline_json')
      if (executorValue.kind === 'inline_json') {
        expect(executorValue.value).toEqual(provider.draft)
      }
      expect(f.kernel.getWorkflowReviewIntent('intent')?.status).toBe('dispatched')
      expect(f.kernel.getWorkflowReviewContract('contract')).toBeNull()
      expect(
        await dispatcher.dispatch({
          ...f.call,
          authorization: { ...f.call.authorization, turnId: 'new-turn', callId: 'new-call' }
        })
      ).toEqual({ ...dispatched, replayed: true })
      expect(provider.sends).toHaveLength(2)
    } finally {
      db.close()
    }
  })
})
