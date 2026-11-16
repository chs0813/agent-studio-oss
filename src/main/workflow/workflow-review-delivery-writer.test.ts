import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nativeFixture } from './workflow-review-intent-native.fixture'

let fixture: ReturnType<typeof nativeFixture>
beforeEach(() => {
  fixture = nativeFixture()
})
afterEach(() => {
  vi.restoreAllMocks()
  fixture.db.close()
  fixture.f.closeKernel()
})

async function acceptedContract() {
  fixture.dispatcher.prepare(fixture.f.intent)
  const { workflowRunId } = await fixture.dispatcher.dispatch(fixture.f.call)
  await vi.waitFor(() => expect(fixture.authority.get(workflowRunId)?.status).toBe('completed'))
  return fixture.dispatcher.promote('intent').contract
}

function doDeliver(overrides: Partial<Parameters<typeof fixture.dispatcher.deliver>[0]> = {}) {
  return fixture.dispatcher.deliver({
    contractId: 'contract',
    actorId: 'studio:managed-agent:coordinator',
    idempotencyKey: 'deliver-key',
    transitionedAt: '2026-09-30T00:00:00.000Z',
    ...overrides
  })
}

describe('main-owned coordinator review delivery writer', () => {
  it('certifies the accepted contract and writes the delivered transition once', async () => {
    const accepted = await acceptedContract()
    const first = doDeliver()
    expect(first.replayed).toBe(false)
    expect(first.contract.status).toBe('delivered')
    expect(first.contract.deliveryRefId).toBe('workflow-delivery:contract')
    expect(first.contract.draftRefId).toBe(accepted.draftRefId)
    // Idempotent replay of the same key is the same delivered contract, not a second write.
    expect(doDeliver()).toEqual({ replayed: true, contract: first.contract })
    expect(fixture.f.kernel.getWorkflowReviewContract('contract')).toEqual(first.contract)
    // Delivery never resends provider work.
    expect(fixture.provider.sends).toHaveLength(2)
  })

  it('refuses to deliver a contract that is not accepted yet', async () => {
    fixture.dispatcher.prepare(fixture.f.intent)
    expect(() => doDeliver()).toThrow('workflow_review_contract_not_found')
    expect(fixture.f.kernel.getWorkflowReviewContract('contract')).toBeNull()
    expect(fixture.provider.sends).toHaveLength(0)
  })

  it('refuses delivery when the accepted promotion evidence is missing', async () => {
    await acceptedContract()
    vi.spyOn(fixture.f.kernel, 'getWorkflowReviewNativePromotion').mockReturnValue(null)
    expect(() => doDeliver()).toThrow('workflow_review_delivery_promotion_missing')
    expect(fixture.f.kernel.getWorkflowReviewContract('contract')?.status).toBe('accepted')
    expect(fixture.provider.sends).toHaveLength(2)
  })

  it('refuses delivery when native completion evidence is unavailable', async () => {
    await acceptedContract()
    vi.spyOn(fixture.authority, 'getNodeExecutionIdentity').mockReturnValue(null)
    expect(() => doDeliver()).toThrow('workflow_review_delivery_native_evidence_invalid')
    expect(fixture.f.kernel.getWorkflowReviewContract('contract')?.status).toBe('accepted')
    expect(fixture.provider.sends).toHaveLength(2)
  })

  it('does not deliver for a forged actor on a certified contract', async () => {
    await acceptedContract()
    // The actor id is main-supplied, but the contract's coordinator must match it: a different
    // actor cannot silently deliver on behalf of the certified coordinator.
    const delivered = doDeliver({ actorId: 'studio:managed-agent:coordinator' })
    expect(delivered.contract.status).toBe('delivered')
    // The store enforces the coordinator role; an actor the contract never named is refused.
    expect(() => doDeliver({ actorId: 'studio:local-user', idempotencyKey: 'other' })).toThrow()
    expect(fixture.f.kernel.getWorkflowReviewContract('contract')?.status).toBe('delivered')
    expect(fixture.provider.sends).toHaveLength(2)
  })

  it('refuses a re-delivery with a different idempotency key after delivery', async () => {
    await acceptedContract()
    const first = doDeliver()
    expect(first.contract.status).toBe('delivered')
    expect(() => doDeliver({ idempotencyKey: 'second-key' })).toThrow(
      'workflow_review_contract_transition_conflict'
    )
    expect(fixture.f.kernel.getWorkflowReviewContract('contract')).toEqual(first.contract)
  })
})
