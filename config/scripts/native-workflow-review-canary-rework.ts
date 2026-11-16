import { setTimeout as delay } from 'node:timers/promises'
import {
  REVIEW_CANARY_MAX_REWORK,
  REVIEW_CANARY_ROUND_TIMEOUT_MS
} from './native-workflow-review-canary-watchdog'
import { reviewCanaryCoordinatorToolPrompt } from './native-workflow-review-canary-coordinator-prompt'
import type { RoomV2Event } from '../../src/shared/room-v2-types'
import type { CollaborationKernelRepository } from '../../src/main/collaboration-kernel/collaboration-kernel-repository'
import type { WorkflowReviewIntentDispatcher } from '../../src/main/workflow/workflow-review-intent-dispatcher'

/** Dispatch a real revision, then verify it consumed the rejected version. */
export async function runReviewCanaryRework(input: {
  kernel: Pick<
    CollaborationKernelRepository,
    | 'getWorkflowReviewContract'
    | 'getWorkflowReviewIntentByContractRound'
    | 'getWorkflowReviewRoundInput'
  >
  dispatcher: Pick<WorkflowReviewIntentDispatcher, 'readVerdictEvidence'>
  delivery: { deliver: (event: RoomV2Event) => Promise<unknown> }
  send: (body: string, key: string) => RoomV2Event
  contractId: string
  intentId: string
  grantId: string
  runId: number
  toolName: string
  promoted: string
  /** Test injection requires a real rejection/revision before the caller may deliver. */
  requireRework?: boolean
  getNativeStatus?: (runId: string) => string | undefined
  getPromotionError?: () => string | null
  timeoutMs?: number
}) {
  const { kernel, dispatcher, delivery, send, contractId, intentId, grantId, runId, toolName } =
    input
  if (input.promoted !== 'rework_requested') {
    if (input.requireRework) {
      throw new Error('canary_injected_requirement_not_reworked')
    }
    return {
      promoted: input.promoted,
      reworkRounds: 0,
      round0DraftRefId: null,
      round1DraftRefId: null,
      acceptedIntentId: intentId
    }
  }
  const round0 = dispatcher.readVerdictEvidence(intentId)
  const round0DraftRefId = round0.draftRefId
  let previousDraftRefId = round0DraftRefId
  let round1DraftRefId: string | null = null
  const maxRework = Math.min(
    kernel.getWorkflowReviewContract(contractId)?.maxRework ?? 0,
    REVIEW_CANARY_MAX_REWORK
  )
  for (let round = 1; round <= maxRework; round++) {
    const current = kernel.getWorkflowReviewContract(contractId)
    if (!current || current.reworkCount >= current.maxRework) {
      throw new Error('canary_rework_budget_exhausted')
    }
    const key = round === 1 ? `${intentId}-rework` : `${intentId}-rework-${round}`
    const reworkEvent = send(
      reviewCanaryCoordinatorToolPrompt(
        toolName,
        {
          contractId,
          round,
          grantId,
          idempotencyKey: key
        },
        'REWORKDISPATCHED'
      ),
      `review-rework-${runId}-${round}`
    )
    await delivery.deliver(reworkEvent)
    const deadline = Date.now() + (input.timeoutMs ?? REVIEW_CANARY_ROUND_TIMEOUT_MS)
    let promoted: string | null = null
    let acceptedIntentId: string | null = null
    while (Date.now() < deadline) {
      const intent = kernel.getWorkflowReviewIntentByContractRound(contractId, round)
      const contract = kernel.getWorkflowReviewContract(contractId)
      if (
        intent &&
        contract?.workflowRunId === intent.workflowRunId &&
        (contract.status === 'accepted' || contract.status === 'rework_requested')
      ) {
        promoted = contract.status
        acceptedIntentId = intent.intentId
        break
      }
      const error = input.getPromotionError?.()
      if (error) {
        throw new Error(error)
      }
      const status = intent?.workflowRunId
        ? input.getNativeStatus?.(intent.workflowRunId)
        : undefined
      if (status === 'failed' || status === 'cancelled') {
        throw new Error(`canary_native_run_${status}`)
      }
      await delay(500)
    }
    if (!promoted || !acceptedIntentId) {
      throw new Error('canary_rework_not_accepted')
    }
    const evidence = dispatcher.readVerdictEvidence(acceptedIntentId)
    const intent = kernel.getWorkflowReviewIntentByContractRound(contractId, round)
    const roundInput = intent?.workflowRunId
      ? kernel.getWorkflowReviewRoundInput(intent.workflowRunId)
      : null
    if (
      !roundInput ||
      roundInput.round !== round ||
      roundInput.previousDraftRefId !== previousDraftRefId ||
      !roundInput.reasons
    ) {
      throw new Error('canary_rework_round_input_invalid')
    }
    if (evidence.draftRefId === previousDraftRefId) {
      throw new Error('canary_rework_draft_unchanged')
    }
    round1DraftRefId ??= evidence.draftRefId
    if (promoted === 'accepted') {
      return { promoted, reworkRounds: round, round0DraftRefId, round1DraftRefId, acceptedIntentId }
    }
    previousDraftRefId = evidence.draftRefId
  }
  throw new Error('canary_rework_budget_exhausted')
}
