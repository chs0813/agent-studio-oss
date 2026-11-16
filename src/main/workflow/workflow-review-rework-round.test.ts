import { describe, expect, it, vi } from 'vitest'

import { nativeFixture } from './workflow-review-intent-native.fixture'

/** The reviewer returns this verdict for the next round, so a test can drive accept or rework. */
function setVerdict(
  fixture: ReturnType<typeof nativeFixture>,
  decision: 'accept' | 'rework',
  draft: unknown = fixture.provider.draft
) {
  fixture.provider.review.decision = decision
  fixture.provider.review.receivedDraft = draft
}

/**
 * A real reviewer asked to write out the missing requirements returns a list, not one string. The
 * verdict schema accepts both; this pins that a list-shaped rework still yields a bound round input.
 */
function setListedReasons(fixture: ReturnType<typeof nativeFixture>, reasons: string[]) {
  fixture.provider.review.decision = 'rework'
  fixture.provider.review.receivedDraft = fixture.provider.draft
  fixture.provider.review.reasons = reasons
}

async function settle(fixture: ReturnType<typeof nativeFixture>, workflowRunId: string) {
  await vi.waitFor(() => expect(fixture.authority.get(workflowRunId)?.status).toBe('completed'))
}

describe('bounded native review rework rounds', () => {
  it('rejects a round the contract has not authorized and still promotes round 0', async () => {
    const fixture = nativeFixture()
    fixture.dispatcher.prepare(fixture.f.intent)
    setVerdict(fixture, 'rework')
    const { workflowRunId } = await fixture.dispatcher.dispatch(fixture.f.call)
    await settle(fixture, workflowRunId)
    fixture.dispatcher.promote('intent')
    expect(fixture.f.kernel.getWorkflowReviewContract('contract')?.status).toBe('rework_requested')

    // A coordinator may not invent round 1 out of band: the round number comes from the contract.
    expect(() =>
      fixture.dispatcher.prepare({ ...fixture.f.intent, round: 1, idempotencyKey: 'invented' })
    ).toThrow('workflow_review_intent_rework_fields_invalid')

    // The same key is an exact replay, not a second round.
    const round = fixture.dispatcher.prepareReworkRound({
      contractId: 'contract',
      idempotencyKey: 'rework-key',
      coordinator: fixture.f.call.authorization
    })
    expect(round.replayed).toBe(false)
    expect(round.intent.round).toBe(1)
    expect(round.intent.expectedDraftRefId).toBeTruthy()
    // The same key is an exact replay, and a different key is a refused second round, so the
    // chain cannot be widened after it has been started.
    expect(
      fixture.dispatcher.prepareReworkRound({
        contractId: 'contract',
        idempotencyKey: 'rework-key',
        coordinator: fixture.f.call.authorization
      }).replayed
    ).toBe(true)
    expect(() =>
      fixture.dispatcher.prepareReworkRound({
        contractId: 'contract',
        idempotencyKey: 'second-key',
        coordinator: fixture.f.call.authorization
      })
    ).toThrow('workflow_review_rework_round_exists')
  })

  it('runs the rework round as its own native run and accepts on the second verdict', async () => {
    const fixture = nativeFixture()
    fixture.dispatcher.prepare(fixture.f.intent)
    setVerdict(fixture, 'rework')
    const first = await fixture.dispatcher.dispatch(fixture.f.call)
    await settle(fixture, first.workflowRunId)
    fixture.dispatcher.promote('intent')
    const firstContract = fixture.f.kernel.getWorkflowReviewContract('contract')!
    expect(firstContract.status).toBe('rework_requested')
    expect(firstContract.reworkCount).toBe(1)

    const round = fixture.dispatcher.prepareReworkRound({
      contractId: 'contract',
      idempotencyKey: 'rework-key',
      coordinator: fixture.f.call.authorization
    })
    setVerdict(fixture, 'accept')
    const second = await fixture.dispatcher.dispatch({
      ...fixture.f.call,
      request: {
        contractId: 'contract',
        round: 1,
        grantId: 'grant',
        idempotencyKey: 'rework-dispatch-key',
        expectedDraftRefId: round.intent.expectedDraftRefId
      }
    })
    expect(second.workflowRunId).not.toBe(first.workflowRunId)
    await settle(fixture, second.workflowRunId)

    // Re-promoting round 0 after the contract moved on is an exact replay of the original write:
    // it must not overwrite the rework round's result, and it must not resend provider work.
    expect(fixture.dispatcher.promote('intent').replayed).toBe(true)
    expect(fixture.f.kernel.getWorkflowReviewContract('contract')?.status).toBe('rework_requested')
    const sendsBefore = fixture.provider.sends.length
    fixture.dispatcher.promote(round.intent.intentId)
    expect(fixture.provider.sends).toHaveLength(sendsBefore)
    const accepted = fixture.f.kernel.getWorkflowReviewContract('contract')!
    expect(accepted.status).toBe('accepted')
    expect(accepted.reworkCount).toBe(0)
    expect(accepted.deliveryRefId).toBeUndefined()
    expect(fixture.dispatcher.promote(round.intent.intentId)).toEqual({
      replayed: true,
      contract: accepted
    })
    expect(fixture.provider.sends).toHaveLength(sendsBefore)
  })

  it('normalizes a list-shaped rework reasons into the bound round input', async () => {
    const fixture = nativeFixture()
    fixture.dispatcher.prepare(fixture.f.intent)
    setListedReasons(fixture, ['缺少 [R5]：独立浏览器与整机隔离的区别', '未标注来源版本'])
    const first = await fixture.dispatcher.dispatch(fixture.f.call)
    await settle(fixture, first.workflowRunId)
    fixture.dispatcher.promote('intent')
    const round = fixture.dispatcher.prepareReworkRound({
      contractId: 'contract',
      idempotencyKey: 'rework-key',
      coordinator: fixture.f.call.authorization
    })
    setVerdict(fixture, 'accept')
    const second = await fixture.dispatcher.dispatch({
      ...fixture.f.call,
      request: {
        contractId: 'contract',
        round: 1,
        grantId: 'grant',
        idempotencyKey: 'rework-dispatch-key',
        expectedDraftRefId: round.intent.expectedDraftRefId
      }
    })
    await settle(fixture, second.workflowRunId)
    const roundInput = fixture.f.kernel.getWorkflowReviewRoundInput(second.workflowRunId)!
    // Both lines reach the executor, joined into the one text form main persists.
    expect(roundInput.reasons).toBe('缺少 [R5]：独立浏览器与整机隔离的区别\n未标注来源版本')
    expect(
      fixture.provider.sends.some((send) =>
        send.prompt.includes('缺少 [R5]：独立浏览器与整机隔离的区别')
      )
    ).toBe(true)
  })

  it('opens the round from a coordinator round-1 call, with main owning the round identity', async () => {
    const fixture = nativeFixture()
    fixture.dispatcher.prepare(fixture.f.intent)
    setVerdict(fixture, 'rework')
    const first = await fixture.dispatcher.dispatch(fixture.f.call)
    await settle(fixture, first.workflowRunId)
    fixture.dispatcher.promote('intent')
    const firstContract = fixture.f.kernel.getWorkflowReviewContract('contract')!

    // No intent exists for round 1 yet; the coordinator's own tool call is what makes main open it.
    expect(fixture.f.kernel.getWorkflowReviewIntentByContractRound('contract', 1)).toBeNull()
    setVerdict(fixture, 'accept')
    // The coordinator names only the round and its own idempotency key; main derives everything
    // else, including the draft the round must revise.
    const second = await fixture.dispatcher.dispatch({
      ...fixture.f.call,
      request: {
        contractId: 'contract',
        round: 1,
        grantId: 'grant',
        idempotencyKey: 'coordinator-round-1'
      }
    })
    expect(second.workflowRunId).not.toBe(first.workflowRunId)
    const opened = fixture.f.kernel.getWorkflowReviewIntentByContractRound('contract', 1)!
    expect(opened.round).toBe(1)
    // Main derived the draft ref from its own predecessor evidence, and the executor's bound input
    // names exactly that draft — not a value the coordinator supplied.
    expect(opened.expectedDraftRefId).toBe(firstContract.draftRefId)
    const roundInput = fixture.f.kernel.getWorkflowReviewRoundInput(second.workflowRunId)!
    expect(roundInput.previousDraftRefId).toBe(firstContract.draftRefId)
    await settle(fixture, second.workflowRunId)
    fixture.dispatcher.promote(opened.intentId)
    expect(fixture.f.kernel.getWorkflowReviewContract('contract')?.status).toBe('accepted')
  })

  it('refuses a coordinator round-1 call the contract has not authorized', async () => {
    const fixture = nativeFixture()
    fixture.dispatcher.prepare(fixture.f.intent)
    setVerdict(fixture, 'accept')
    const first = await fixture.dispatcher.dispatch(fixture.f.call)
    await settle(fixture, first.workflowRunId)
    fixture.dispatcher.promote('intent')
    // The contract is accepted, so there is no outstanding rework request to open a round for.
    await expect(
      fixture.dispatcher.dispatch({
        ...fixture.f.call,
        request: {
          contractId: 'contract',
          round: 1,
          grantId: 'grant',
          idempotencyKey: 'coordinator-round-1',
          expectedDraftRefId: 'x'
        }
      })
    ).rejects.toThrow('workflow_review_rework_request_mismatch')
    expect(fixture.f.kernel.getWorkflowReviewIntentByContractRound('contract', 1)).toBeNull()
  })

  it('feeds the rework round the bound predecessor instead of repeating round 0 verbatim', async () => {
    const fixture = nativeFixture()
    fixture.dispatcher.prepare(fixture.f.intent)
    setVerdict(fixture, 'rework')
    const first = await fixture.dispatcher.dispatch(fixture.f.call)
    await settle(fixture, first.workflowRunId)
    fixture.dispatcher.promote('intent')
    const firstContract = fixture.f.kernel.getWorkflowReviewContract('contract')!
    const round0ExecutorPrompt = fixture.provider.sends[0]!.prompt
    // Round 0 is the neutral value: no predecessor, so the binding renders as absent fields.
    expect(round0ExecutorPrompt).toContain('"round":0')
    expect(round0ExecutorPrompt).toContain('"reasons":null')

    const round = fixture.dispatcher.prepareReworkRound({
      contractId: 'contract',
      idempotencyKey: 'rework-key',
      coordinator: fixture.f.call.authorization
    })
    setVerdict(fixture, 'accept')
    const second = await fixture.dispatcher.dispatch({
      ...fixture.f.call,
      request: {
        contractId: 'contract',
        round: 1,
        grantId: 'grant',
        idempotencyKey: 'rework-dispatch-key',
        expectedDraftRefId: round.intent.expectedDraftRefId
      }
    })
    await settle(fixture, second.workflowRunId)

    // The round-1 executor prompt is genuinely different: it names the exact immutable draft the
    // reviewer rejected, the review that rejected it, and the reviewer's own reasons.
    const round1ExecutorPrompt = fixture.provider.sends[2]!.prompt
    expect(round1ExecutorPrompt).not.toBe(round0ExecutorPrompt)
    expect(round1ExecutorPrompt).toContain('"round":1')
    expect(round1ExecutorPrompt).toContain(`"previousDraftRefId":"${firstContract.draftRefId}"`)
    expect(round1ExecutorPrompt).toContain(`"reviewRefId":"${firstContract.reviewRefId}"`)
    expect(round1ExecutorPrompt).toContain('"decision":"rework"')
    expect(round1ExecutorPrompt).toContain('The draft is missing a required section.')

    // The value is durable and keyed by the run, so a restart reads the same input back.
    const roundInput = fixture.f.kernel.getWorkflowReviewRoundInput(second.workflowRunId)!
    expect(roundInput).toMatchObject({
      round: 1,
      previousDraftRefId: firstContract.draftRefId,
      reviewRefId: firstContract.reviewRefId,
      decision: 'rework'
    })
    expect(roundInput.previousDraftSha256).toMatch(/^sha256:[a-f0-9]{64}$/)
  })

  it('refuses a rework round whose predecessor evidence is unavailable', async () => {
    const fixture = nativeFixture()
    fixture.dispatcher.prepare(fixture.f.intent)
    setVerdict(fixture, 'rework')
    const first = await fixture.dispatcher.dispatch(fixture.f.call)
    await settle(fixture, first.workflowRunId)
    fixture.dispatcher.promote('intent')
    const round = fixture.dispatcher.prepareReworkRound({
      contractId: 'contract',
      idempotencyKey: 'rework-key',
      coordinator: fixture.f.call.authorization
    })
    // Drop the predecessor reviewer's transport receipt: its verdict can no longer be proven, so
    // the next round's input cannot be derived and dispatch must fail closed rather than send a
    // prompt with an unbound predecessor.
    const predecessorRun = fixture.authority.get(first.workflowRunId)!
    const reviewerTaskId = predecessorRun.nodes.find((node) => node.nodeId === 'reviewer')!.taskId!
    fixture.db.db
      .prepare("UPDATE tasks SET result = json_remove(result, '$.inputReceipt') WHERE id = ?")
      .run(reviewerTaskId)
    const sendsBefore = fixture.provider.sends.length
    await expect(
      fixture.dispatcher.dispatch({
        ...fixture.f.call,
        request: {
          contractId: 'contract',
          round: 1,
          grantId: 'grant',
          idempotencyKey: 'rework-dispatch-key',
          expectedDraftRefId: round.intent.expectedDraftRefId
        }
      })
    ).rejects.toThrow('workflow_review_input_receipt_missing')
    // Fails closed before the claim: the round stays pending and no provider turn is sent.
    expect(fixture.f.kernel.getWorkflowReviewIntent(round.intent.intentId)?.status).toBe('pending')
    expect(fixture.provider.sends).toHaveLength(sendsBefore)
  })

  it('stops at maxRework instead of opening an unbounded rework chain', async () => {
    const fixture = nativeFixture()
    fixture.dispatcher.prepare({ ...fixture.f.intent, maxRework: 0 })
    setVerdict(fixture, 'rework')
    const first = await fixture.dispatcher.dispatch(fixture.f.call)
    await settle(fixture, first.workflowRunId)
    // A zero-rework contract may not even record the first rework request.
    expect(() => fixture.dispatcher.promote('intent')).toThrow(
      'workflow_review_rework_limit_exceeded'
    )
    expect(fixture.f.kernel.getWorkflowReviewContract('contract')).toBeNull()
  })
})
