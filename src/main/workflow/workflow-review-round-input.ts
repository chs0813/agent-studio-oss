import type { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import type { WorkflowReviewExecutionReader } from './workflow-review-execution-reader'
import type { WorkflowReviewDispatchIntent } from '../../shared/agent-studio/workflow-review-intent'
import {
  workflowReviewInitialRoundInput,
  type WorkflowReviewRoundInput
} from '../../shared/agent-studio/workflow-review-round-input'
import { workflowReviewVerdictReasons } from '../../shared/agent-studio/workflow-review-verdict'
import { readWorkflowReviewVerdictEvidence } from './workflow-review-verdict-evidence'
import { formatPromptValue } from './workflow-data-plane-utils'
import { workflowPromptHash } from './workflow-prompt-evidence'
import { CollaborationReferenceSchema } from '../../shared/agent-studio/collaboration-kernel-types'

/**
 * Main-derived round input for one dispatch intent.
 *
 * Round 0 is neutral by construction. A rework round is built only from the *verified* verdict
 * evidence of its predecessor intent — the same evidence the promotion chain authenticated — so
 * the executor's input can never be coordinator-supplied text. The draft is carried by durable
 * reference and content hash (not a second copy of the bytes), so the executor answers to the
 * exact immutable draft the reviewer read.
 */
export function buildWorkflowReviewRoundInput(input: {
  intent: WorkflowReviewDispatchIntent
  kernel: CollaborationKernelRepository
  authority: WorkflowReviewExecutionReader
}): WorkflowReviewRoundInput {
  const { intent, kernel, authority } = input
  if (intent.round === 0) {
    return workflowReviewInitialRoundInput()
  }
  const predecessor = kernel.getWorkflowReviewIntentByContractRound(
    intent.contractId,
    intent.round - 1
  )
  if (!predecessor) {
    throw new Error('workflow_review_round_input_predecessor_missing')
  }
  const evidence = readWorkflowReviewVerdictEvidence({
    intentId: predecessor.intentId,
    kernel,
    authority
  })
  if (evidence.verdict.decision !== 'rework') {
    throw new Error('workflow_review_round_input_verdict_not_rework')
  }
  const reasons = workflowReviewVerdictReasons(evidence.verdict)
  if (!reasons) {
    throw new Error('workflow_review_round_input_reasons_missing')
  }
  const stored = kernel.getReference(evidence.draftRefId)
  const parsed = stored ? CollaborationReferenceSchema.safeParse(stored) : null
  if (!parsed?.success || parsed.data.kind !== 'inline_json') {
    throw new Error('workflow_review_round_input_draft_unavailable')
  }
  return {
    round: intent.round,
    previousDraftRefId: evidence.draftRefId,
    previousDraftSha256: workflowPromptHash(formatPromptValue(parsed.data.value), 'value'),
    reviewRefId: evidence.reviewRefId,
    decision: 'rework',
    reasons
  }
}
