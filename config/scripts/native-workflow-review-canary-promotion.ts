import { setTimeout as delay } from 'node:timers/promises'
import { REVIEW_CANARY_ROUND_TIMEOUT_MS } from './native-workflow-review-canary-watchdog'
import type { CollaborationKernelRepository } from '../../src/main/collaboration-kernel/collaboration-kernel-repository'

/** A failed native run must not masquerade as a promotion timeout. */
export async function waitForReviewCanaryPromotion(input: {
  kernel: Pick<
    CollaborationKernelRepository,
    'getWorkflowReviewContract' | 'getWorkflowReviewIntentByContractRound'
  >
  contractId: string
  getPromotionError: () => string | null
  getNativeStatus: (runId: string) => string | undefined
  onPoll: () => void
  timeoutMs?: number
}): Promise<'accepted' | 'rework_requested'> {
  const deadline = Date.now() + (input.timeoutMs ?? REVIEW_CANARY_ROUND_TIMEOUT_MS)
  while (Date.now() < deadline) {
    input.onPoll()
    const contract = input.kernel.getWorkflowReviewContract(input.contractId)
    if (contract?.status === 'accepted' || contract?.status === 'rework_requested') {
      return contract.status
    }
    const error = input.getPromotionError()
    if (error) {
      throw new Error(error)
    }
    const runId =
      contract?.workflowRunId ??
      input.kernel.getWorkflowReviewIntentByContractRound(input.contractId, 0)?.workflowRunId
    const status = runId ? input.getNativeStatus(runId) : undefined
    if (status === 'failed' || status === 'cancelled') {
      throw new Error(`canary_native_run_${status}`)
    }
    await delay(500)
  }
  throw new Error('canary_review_not_promoted')
}
