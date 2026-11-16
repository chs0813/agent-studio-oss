import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { WorkflowReviewContract } from '../../src/shared/agent-studio/workflow-review-contract'
import { nativeFixture } from '../../src/main/workflow/workflow-review-intent-native.fixture'
import { waitForReviewCanaryPromotion } from './native-workflow-review-canary-promotion'

let fixture: ReturnType<typeof nativeFixture>
beforeEach(async () => {
  fixture = nativeFixture()
  fixture.dispatcher.prepare(fixture.f.intent)
  const { workflowRunId } = await fixture.dispatcher.dispatch(fixture.f.call)
  await vi.waitFor(() => expect(fixture.authority.get(workflowRunId)?.status).toBe('completed'))
  fixture.dispatcher.promote('intent')
})
afterEach(() => {
  fixture.db.close()
  fixture.f.closeKernel()
})

function input() {
  return {
    kernel: {
      getWorkflowReviewContract: vi.fn((): WorkflowReviewContract | null => null),
      getWorkflowReviewIntentByContractRound:
        fixture.f.kernel.getWorkflowReviewIntentByContractRound.bind(fixture.f.kernel)
    },
    contractId: 'contract',
    getPromotionError: vi.fn((): string | null => null),
    getNativeStatus: vi.fn((): string | undefined => undefined),
    onPoll: vi.fn(),
    timeoutMs: 1_000
  }
}

it.each(['accepted', 'rework_requested'] as const)(
  'returns the promoted %s state',
  async (status) => {
    const request = input()
    const contract = fixture.f.kernel.getWorkflowReviewContract('contract')
    if (!contract) {
      throw new Error('fixture_contract_missing')
    }
    request.kernel.getWorkflowReviewContract.mockReturnValue({ ...contract, status })
    await expect(waitForReviewCanaryPromotion(request)).resolves.toBe(status)
    expect(request.onPoll).toHaveBeenCalledOnce()
  }
)

it.each(['failed', 'cancelled'])('fails immediately on a native %s run', async (status) => {
  const request = input()
  request.getNativeStatus.mockReturnValue(status)
  await expect(waitForReviewCanaryPromotion(request)).rejects.toThrow(`canary_native_run_${status}`)
})

it('preserves the explicit promotion error', async () => {
  const request = input()
  request.getPromotionError.mockReturnValue('workflow_review_promotion_rejected')
  await expect(waitForReviewCanaryPromotion(request)).rejects.toThrow(
    'workflow_review_promotion_rejected'
  )
})

it('does not accept a deadline without promotion', async () => {
  await expect(waitForReviewCanaryPromotion({ ...input(), timeoutMs: 0 })).rejects.toThrow(
    'canary_review_not_promoted'
  )
})
