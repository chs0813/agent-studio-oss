import { describe, expect, it, vi } from 'vitest'
import { dispatcherFixture } from './workflow-review-intent-dispatcher.fixture'

describe('WorkflowReviewIntentDispatcher protocol', () => {
  it('prepares one pending intent and claims/starts exactly once', async () => {
    const f = dispatcherFixture()
    expect(f.dispatcher.prepare(f.intent).replayed).toBe(false)
    const result = await f.dispatcher.dispatch(f.call)
    expect(result).toEqual({
      workflowRunId: expect.stringMatching(/^review-intent:/),
      replayed: false
    })
    expect(f.startPrepared).toHaveBeenCalledTimes(1)
    expect(f.kernel.getWorkflowReviewIntent('intent')?.status).toBe('dispatched')
    expect(f.kernel.getWorkflowReviewIntent('intent')?.workflowRunId).toBe(result.workflowRunId)
    expect(f.call.assertCurrent).toHaveBeenCalled()
  })

  it('reconciles a duplicate/new-turn same key without starting again', async () => {
    const f = dispatcherFixture()
    f.dispatcher.prepare(f.intent)
    const first = await f.dispatcher.dispatch(f.call)
    const nextCall = {
      ...f.call,
      authorization: { ...f.call.authorization, turnId: 'new-turn', callId: 'new-call' },
      assertCurrent: vi.fn()
    }
    const second = await f.dispatcher.dispatch(nextCall)
    expect(second).toEqual({ workflowRunId: first.workflowRunId, replayed: true })
    expect(f.startPrepared).toHaveBeenCalledTimes(1)
  })

  it('rejects a changed key after the original dispatch claim', async () => {
    const f = dispatcherFixture()
    f.dispatcher.prepare(f.intent)
    await f.dispatcher.dispatch(f.call)
    await expect(
      f.dispatcher.dispatch({
        ...f.call,
        request: { ...f.call.request, idempotencyKey: 'other-key' }
      })
    ).rejects.toThrow('room_review_intent_claim_conflict')
    expect(f.startPrepared).toHaveBeenCalledTimes(1)
  })

  it('marks unknown authority failure uncertain and does not resend', async () => {
    const f = dispatcherFixture()
    f.dispatcher.prepare(f.intent)
    f.startPrepared.mockRejectedValueOnce(new Error('native unavailable'))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await expect(f.dispatcher.dispatch(f.call)).rejects.toThrow(
      'room_review_round_reconcile_required'
    )
    expect(warn).toHaveBeenCalledWith(
      '[workflow-review] dispatch did not confirm start',
      expect.objectContaining({ intentId: 'intent', error: 'native unavailable' })
    )
    warn.mockRestore()
    expect(f.kernel.getWorkflowReviewIntent('intent')?.status).toBe('uncertain')
    await expect(f.dispatcher.dispatch(f.call)).rejects.toThrow(
      'room_review_round_reconcile_required'
    )
    expect(f.startPrepared).toHaveBeenCalledTimes(1)
  })

  it('requires the claimed native run to exist before reconciliation', async () => {
    const f = dispatcherFixture()
    f.dispatcher.prepare(f.intent)
    f.startPrepared.mockImplementationOnce(async (_input, check) => {
      check?.()
      throw new Error('lost')
    })
    await expect(f.dispatcher.dispatch(f.call)).rejects.toThrow(
      'room_review_round_reconcile_required'
    )
    f.runs.clear()
    f.identities.clear()
    await expect(f.dispatcher.dispatch(f.call)).rejects.toThrow(
      'room_review_round_reconcile_required'
    )
    expect(f.startPrepared).toHaveBeenCalledTimes(1)
  })

  it.each(['correlationId', 'executionPlanHash', 'definitionVersion'] as const)(
    'rejects substituted native %s without resending',
    async (field) => {
      const f = dispatcherFixture()
      f.dispatcher.prepare(f.intent)
      const first = await f.dispatcher.dispatch(f.call)
      const original = f.identities.get(first.workflowRunId)!
      f.identities.set(
        first.workflowRunId,
        field === 'definitionVersion'
          ? { ...original, definitionVersion: 99 }
          : { ...original, [field]: 'substituted' }
      )
      await expect(f.dispatcher.dispatch(f.call)).rejects.toThrow(
        'room_review_round_reconcile_required'
      )
      expect(f.startPrepared).toHaveBeenCalledTimes(1)
    }
  )

  it('reconciles an uncertain effect that has a matching native run without resending', async () => {
    const f = dispatcherFixture()
    f.dispatcher.prepare(f.intent)
    const start = f.startPrepared.getMockImplementation()!
    f.startPrepared.mockImplementationOnce(async (...args) => {
      await start(...args)
      throw new Error('receipt lost after native start')
    })
    await expect(f.dispatcher.dispatch(f.call)).rejects.toThrow(
      'room_review_round_reconcile_required'
    )
    const original = f.kernel.getWorkflowReviewIntent('intent')!
    expect(original.status).toBe('uncertain')
    const result = await f.dispatcher.dispatch({
      ...f.call,
      authorization: { ...f.call.authorization, turnId: 'new-turn' }
    })
    expect(result).toEqual({ replayed: true, workflowRunId: original.workflowRunId })
    expect(f.kernel.getWorkflowReviewIntent('intent')?.status).toBe('dispatched')
    expect(f.kernel.getWorkflowReviewIntent('intent')?.claim).toEqual(original.claim)
    expect(f.startPrepared).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['stale authorization', { turnId: 'stale' }],
    ['fake coordinator', { agentId: 'fake' }],
    ['fake grant', { grantId: 'fake' }]
  ])('rejects %s before claim/start', async (_name, patch) => {
    const f = dispatcherFixture()
    f.dispatcher.prepare(f.intent)
    const authorization = { ...f.call.authorization, ...patch }
    const call = {
      ...f.call,
      authorization,
      assertCurrent: vi.fn(() => {
        if (_name === 'stale authorization') {
          throw new Error('room_agent_tool_turn_denied')
        }
      })
    }
    await expect(f.dispatcher.dispatch(call)).rejects.toThrow()
    expect(f.startPrepared).not.toHaveBeenCalled()
    expect(f.kernel.getWorkflowReviewIntent('intent')?.status).toBe('pending')
  })

  it.each(['workflowRunId', 'workflowId'] as const)(
    'rejects a substituted run %s without resending',
    async (field) => {
      const f = dispatcherFixture()
      f.dispatcher.prepare(f.intent)
      const first = await f.dispatcher.dispatch(f.call)
      const run = f.runs.get(first.workflowRunId)!
      f.runs.set(
        first.workflowRunId,
        field === 'workflowRunId'
          ? { ...run, workflowRunId: 'substituted' }
          : { ...run, definition: { ...run.definition, workflowId: 'substituted' } }
      )
      await expect(f.dispatcher.dispatch(f.call)).rejects.toThrow(
        'room_review_round_reconcile_required'
      )
      expect(f.startPrepared).toHaveBeenCalledTimes(1)
    }
  )
  it('marks a durable claimed intent dispatched when matching native run already exists', async () => {
    const f = dispatcherFixture()
    f.dispatcher.prepare(f.intent)
    const transition = vi.spyOn(f.kernel, 'transitionWorkflowReviewIntent')
    transition.mockImplementationOnce(() => {
      throw new Error('crash before dispatch receipt')
    })
    transition.mockImplementationOnce(() => {
      throw new Error('crash before uncertainty receipt')
    })
    await expect(f.dispatcher.dispatch(f.call)).rejects.toThrow('crash before uncertainty receipt')
    expect(f.kernel.getWorkflowReviewIntent('intent')?.status).toBe('claimed')
    transition.mockRestore()
    const result = await f.dispatcher.dispatch(f.call)
    expect(result.replayed).toBe(true)
    expect(f.kernel.getWorkflowReviewIntent('intent')?.status).toBe('dispatched')
    expect(f.startPrepared).toHaveBeenCalledTimes(1)
  })
  it('rejects a coordinator round-1 call that names a different draft than main derived', async () => {
    const f = dispatcherFixture()
    f.dispatcher.prepare(f.intent)
    // A round->0 call with no intent yet is refused unless the contract has an outstanding rework
    // request, so build that state first: accept is not needed, only the guard's precondition.
    f.intent.round = 0
    await expect(
      f.dispatcher.dispatch({
        ...f.call,
        request: {
          contractId: 'contract',
          round: 1,
          grantId: 'grant',
          idempotencyKey: 'round-1',
          expectedDraftRefId: 'a-draft-the-contract-never-named'
        }
      })
    ).rejects.toThrow()
    expect(f.kernel.getWorkflowReviewIntentByContractRound('contract', 1)).toBeNull()
  })

  it('rejects a partial reviewer draft binding', () => {
    const f = dispatcherFixture((graph) => {
      graph.nodes.find((node) => node.id === 'reviewer')!.config.bindings = {
        draft: { kind: 'node_output', nodeId: 'executor', port: 'result', path: 'title' }
      }
    })
    expect(() => f.dispatcher.prepare(f.intent)).toThrow('room_review_draft_binding_denied')
  })
  it('rejects changed graph targets before persisting intent', () => {
    const f = dispatcherFixture((graph) => {
      graph.nodes.find((node) => node.id === 'reviewer')!.config.target = {
        mode: 'fixed_agent',
        agentId: 'executor'
      }
    })
    expect(() => f.dispatcher.prepare(f.intent)).toThrow('room_review_graph_denied')
    expect(f.kernel.listWorkflowReviewIntents()).toEqual([])
  })
  it('rejects missing reviewer session before persisting intent', () => {
    const f = dispatcherFixture()
    f.agents[2]!.providerSession = undefined
    expect(() => f.dispatcher.prepare(f.intent)).toThrow('room_review_target_session_unavailable')
    expect(f.kernel.listWorkflowReviewIntents()).toEqual([])
  })
  it('rejects a shared coordinator/executor session before persisting intent', () => {
    const f = dispatcherFixture()
    f.agents[1]!.providerSession = { key: 'session_id', id: f.intent.coordinator.sessionId }
    expect(() => f.dispatcher.prepare(f.intent)).toThrow(
      'room_review_independent_sessions_required'
    )
    expect(f.kernel.listWorkflowReviewIntents()).toEqual([])
  })
})
