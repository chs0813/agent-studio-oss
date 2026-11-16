import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nativeFixture } from './workflow-review-intent-native.fixture'
import { certifyWorkflowReviewDelivery } from './workflow-review-delivery-certification'

let fixture: ReturnType<typeof nativeFixture>
beforeEach(() => {
  fixture = nativeFixture()
})
afterEach(() => {
  vi.restoreAllMocks()
  fixture.db.close()
  fixture.f.closeKernel()
})

async function completeAndPromote() {
  fixture.dispatcher.prepare(fixture.f.intent)
  const { workflowRunId } = await fixture.dispatcher.dispatch(fixture.f.call)
  await vi.waitFor(() => expect(fixture.authority.get(workflowRunId)?.status).toBe('completed'))
  return fixture.dispatcher.promote('intent').contract
}

describe('delivery certification from main-owned native records', () => {
  it('revalidates promotion and host completion without delivering or resending', async () => {
    const contract = await completeAndPromote()
    const input = { contract, kernel: fixture.f.kernel, authority: fixture.authority }
    expect(certifyWorkflowReviewDelivery(input)).toEqual({
      certified: true,
      deliveryRefId: 'workflow-delivery:contract'
    })
    expect(certifyWorkflowReviewDelivery(input)).toEqual(certifyWorkflowReviewDelivery(input))
    expect(fixture.f.kernel.getWorkflowReviewContract('contract')).toEqual(contract)
    expect(contract.deliveryRefId).toBeUndefined()
    expect(fixture.provider.sends).toHaveLength(2)
  })

  it('does not treat a dispatched run with no promotion as an accepted review', async () => {
    const contract = await completeAndPromote()
    vi.spyOn(fixture.f.kernel, 'getWorkflowReviewNativePromotion').mockReturnValue(null)
    expect(
      certifyWorkflowReviewDelivery({
        contract,
        kernel: fixture.f.kernel,
        authority: fixture.authority
      })
    ).toEqual({ certified: false, reason: 'workflow_review_delivery_promotion_missing' })
    expect(fixture.provider.sends).toHaveLength(2)
  })

  it('does not authenticate store history when native completion evidence is missing', async () => {
    const contract = await completeAndPromote()
    vi.spyOn(fixture.authority, 'getNodeExecutionIdentity').mockReturnValue(null)
    expect(
      certifyWorkflowReviewDelivery({
        contract,
        kernel: fixture.f.kernel,
        authority: fixture.authority
      })
    ).toEqual({ certified: false, reason: 'workflow_review_delivery_native_evidence_invalid' })
    expect(fixture.f.kernel.getWorkflowReviewContract('contract')).toEqual(contract)
    expect(fixture.provider.sends).toHaveLength(2)
  })

  it('rejects a caller-supplied contract which differs from the accepted snapshot', async () => {
    const contract = await completeAndPromote()
    expect(
      certifyWorkflowReviewDelivery({
        contract: { ...contract, updatedAt: '2026-09-30T00:00:00.000Z' },
        kernel: fixture.f.kernel,
        authority: fixture.authority
      })
    ).toEqual({ certified: false, reason: 'workflow_review_delivery_accepted_contract_mismatch' })
  })

  it('rejects a stored promotion whose draft differs from the host-reviewed draft', async () => {
    const contract = await completeAndPromote()
    vi.spyOn(fixture.f.kernel, 'getWorkflowReviewNativePromotion').mockReturnValue({
      ...contract,
      draftRefId: 'substituted-draft'
    })
    expect(
      certifyWorkflowReviewDelivery({
        contract,
        kernel: fixture.f.kernel,
        authority: fixture.authority
      })
    ).toEqual({ certified: false, reason: 'workflow_review_delivery_promotion_mismatch' })
  })

  it('certifies separate rework runs even after acceptance clears the counter', async () => {
    fixture.provider.review.decision = 'rework'
    const original = await completeAndPromote()
    const round = fixture.dispatcher.prepareReworkRound({
      contractId: 'contract',
      idempotencyKey: 'revision',
      coordinator: fixture.f.call.authorization
    })
    fixture.provider.review.decision = 'accept'
    const { workflowRunId } = await fixture.dispatcher.dispatch({
      ...fixture.f.call,
      request: {
        ...fixture.f.call.request,
        round: 1,
        idempotencyKey: 'revision-dispatch',
        expectedDraftRefId: original.draftRefId
      }
    })
    await vi.waitFor(() => expect(fixture.authority.get(workflowRunId)?.status).toBe('completed'))
    const contract = fixture.dispatcher.promote(round.intent.intentId).contract
    expect(contract.reworkCount).toBe(0)
    expect(contract.reworkRefIds).toEqual([])
    expect(contract.workflowRunId).not.toBe(original.workflowRunId)
    expect(fixture.f.kernel.getWorkflowReviewNativePromotion('intent')).toEqual(original)
    expect(
      certifyWorkflowReviewDelivery({
        contract,
        kernel: fixture.f.kernel,
        authority: fixture.authority
      })
    ).toEqual({ certified: true, deliveryRefId: 'workflow-delivery:contract' })
    expect(fixture.provider.sends).toHaveLength(4)
    const roundInput = fixture.f.kernel.getWorkflowReviewRoundInput(workflowRunId)!
    vi.spyOn(fixture.f.kernel, 'getWorkflowReviewRoundInput').mockReturnValue({
      ...roundInput,
      previousDraftRefId: 'unrelated-draft'
    })
    expect(
      certifyWorkflowReviewDelivery({
        contract,
        kernel: fixture.f.kernel,
        authority: fixture.authority
      })
    ).toEqual({ certified: false, reason: 'workflow_review_delivery_predecessor_mismatch' })
  })
})
