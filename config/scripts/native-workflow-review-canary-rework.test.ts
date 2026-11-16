import { describe, expect, it, vi } from 'vitest'
import type { RoomV2Event } from '../../src/shared/room-v2-types'
import { nativeFixture } from '../../src/main/workflow/workflow-review-intent-native.fixture'
import { runReviewCanaryRework } from './native-workflow-review-canary-rework'

function event(body: string, idempotencyKey: string): RoomV2Event {
  return {
    schemaVersion: 2,
    id: 'event',
    sequence: 1,
    roomId: 'room',
    type: 'message',
    actor: { kind: 'operator', id: 'operator' },
    correlationId: 'correlation',
    createdAt: '2026-09-30T00:00:00.000Z',
    body,
    idempotencyKey
  }
}

async function fixture(acceptAt = 1) {
  const f = nativeFixture()
  f.dispatcher.prepare(f.f.intent)
  f.provider.review.decision = 'rework'
  f.provider.review.reasons = 'Revise the title'
  const first = await f.dispatcher.dispatch(f.f.call)
  await vi.waitFor(() => expect(f.authority.get(first.workflowRunId)?.status).toBe('completed'))
  f.dispatcher.promote('intent')
  let revision = 0
  const deliver = vi.fn(async () => {
    revision++
    const round = f.dispatcher.prepareReworkRound({
      contractId: 'contract',
      idempotencyKey: `intent-rework-${revision}`,
      coordinator: f.f.call.authorization
    })
    f.provider.draft.title = `Revised competitor report ${revision}`
    f.provider.review.decision = revision >= acceptAt ? 'accept' : 'rework'
    if (revision >= acceptAt) {
      delete f.provider.review.reasons
    } else {
      f.provider.review.reasons = 'Revise the title'
    }
    const next = await f.dispatcher.dispatch({
      ...f.f.call,
      request: {
        contractId: 'contract',
        round: revision,
        grantId: 'grant',
        idempotencyKey: `rework-dispatch-${revision}`,
        expectedDraftRefId: round.intent.expectedDraftRefId
      }
    })
    await vi.waitFor(() => expect(f.authority.get(next.workflowRunId)?.status).toBe('completed'))
    f.dispatcher.promote(round.intent.intentId)
  })
  return {
    f,
    deliver,
    input: {
      kernel: f.f.kernel,
      dispatcher: f.dispatcher,
      delivery: { deliver },
      send: event,
      contractId: 'contract',
      intentId: 'intent',
      grantId: 'grant',
      runId: 1,
      toolName: 'workflow_review_dispatch_round',
      promoted: 'rework_requested'
    }
  }
}

describe('canary rework evidence leg', () => {
  it('refuses a first-round accept before delivery when test injection requires rework', async () => {
    const f = nativeFixture()
    const deliver = vi.fn()
    try {
      f.dispatcher.prepare(f.f.intent)
      const { workflowRunId } = await f.dispatcher.dispatch(f.f.call)
      await vi.waitFor(() => expect(f.authority.get(workflowRunId)?.status).toBe('completed'))
      expect(f.dispatcher.promote('intent').contract.status).toBe('accepted')
      const input = {
        kernel: f.f.kernel,
        dispatcher: f.dispatcher,
        delivery: { deliver },
        send: event,
        contractId: 'contract',
        intentId: 'intent',
        grantId: 'grant',
        runId: 1,
        toolName: 'workflow_review_dispatch_round',
        promoted: 'accepted'
      }
      await expect(runReviewCanaryRework({ ...input, requireRework: true })).rejects.toThrow(
        'canary_injected_requirement_not_reworked'
      )
      expect(deliver).not.toHaveBeenCalled()
      expect(f.f.kernel.getWorkflowReviewContract('contract')?.status).toBe('accepted')
      expect(f.provider.sends).toHaveLength(2)
      await expect(runReviewCanaryRework(input)).resolves.toMatchObject({ reworkRounds: 0 })
    } finally {
      f.db.close()
    }
  })
  it('keeps an accepted first round without dispatching a revision', async () => {
    const f = nativeFixture()
    const deliver = vi.fn()
    const read = vi.spyOn(f.dispatcher, 'readVerdictEvidence')
    const result = await runReviewCanaryRework({
      kernel: f.f.kernel,
      dispatcher: f.dispatcher,
      delivery: { deliver },
      send: event,
      contractId: 'contract',
      intentId: 'intent',
      grantId: 'grant',
      runId: 1,
      toolName: 'workflow_review_dispatch_round',
      promoted: 'accepted'
    })
    expect(result).toEqual({
      promoted: 'accepted',
      acceptedIntentId: 'intent',
      reworkRounds: 0,
      round0DraftRefId: null,
      round1DraftRefId: null
    })
    expect(deliver).not.toHaveBeenCalled()
    expect(read).not.toHaveBeenCalled()
  })

  it('dispatches one revision and reports its bound accepted version', async () => {
    const f = await fixture()
    const result = await runReviewCanaryRework(f.input)
    expect(f.deliver).toHaveBeenCalledTimes(1)
    expect(result.promoted).toBe('accepted')
    expect(result.reworkRounds).toBe(1)
    expect(result.round1DraftRefId).not.toBe(result.round0DraftRefId)
    expect(result.acceptedIntentId).not.toBe('intent')
    expect(f.f.provider.sends).toHaveLength(4)
  })

  it('rejects a revision whose predecessor input no longer names the rejected draft', async () => {
    const f = await fixture()
    const kernel = f.f.f.kernel
    const input = {
      ...f.input,
      kernel: {
        getWorkflowReviewContract: kernel.getWorkflowReviewContract.bind(kernel),
        getWorkflowReviewIntentByContractRound:
          kernel.getWorkflowReviewIntentByContractRound.bind(kernel),
        getWorkflowReviewRoundInput: (runId: string) => {
          const round = kernel.getWorkflowReviewRoundInput(runId)
          return round?.round === 1 ? { ...round, previousDraftRefId: 'wrong-draft' } : round
        }
      }
    }
    await expect(runReviewCanaryRework(input)).rejects.toThrow('canary_rework_round_input_invalid')
  })

  it('stops after the contract budget instead of waiting for a rejected revision to pass', async () => {
    const f = await fixture(3)
    await expect(runReviewCanaryRework(f.input)).rejects.toThrow('canary_rework_budget_exhausted')
    expect(f.deliver).toHaveBeenCalledTimes(1)
    expect(f.f.provider.sends).toHaveLength(4)
    expect(f.f.f.kernel.getWorkflowReviewContract('contract')).toMatchObject({
      status: 'rework_requested',
      reworkCount: 2,
      maxRework: 2
    })
    expect(f.f.f.kernel.getWorkflowReviewIntentByContractRound('contract', 2)).toBeNull()
  })
})
