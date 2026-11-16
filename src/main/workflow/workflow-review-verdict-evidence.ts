import { workflowReviewDraftAcknowledged } from './workflow-review-draft-acknowledgement'
import type { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import type { WorkflowReviewExecutionReader } from './workflow-review-execution-reader'
import { WorkflowReviewVerdictSchema } from '../../shared/agent-studio/workflow-review-verdict'
import { readWorkflowReviewInputEvidence } from './workflow-review-input-evidence'

/** Read-only reviewer verdict evidence; it never transitions the review contract. */
export function readWorkflowReviewVerdictEvidence(input: {
  intentId: string
  kernel: CollaborationKernelRepository
  authority: WorkflowReviewExecutionReader
}) {
  const evidence = readWorkflowReviewInputEvidence(input)
  const intent = input.kernel.getWorkflowReviewIntent(input.intentId)
  const run = intent?.workflowRunId ? input.authority.get(intent.workflowRunId) : null
  const reviewer = run?.nodes.find((node) =>
    node.valueRefs?.some((ref) => ref.refId === evidence.reviewRefId)
  )
  const draft = run?.nodes.find((node) =>
    node.valueRefs?.some((ref) => ref.refId === evidence.draftRefId)
  )
  const value = reviewer?.valueRefs?.[0]
  const draftValue = draft?.valueRefs?.[0]
  if (!value || !draftValue || value.kind !== 'inline_json' || draftValue.kind !== 'inline_json') {
    throw new Error('workflow_review_verdict_output_missing')
  }
  const verdict = WorkflowReviewVerdictSchema.safeParse(value.value)
  if (
    !verdict.success ||
    !workflowReviewDraftAcknowledged(verdict.data.receivedDraft, draftValue.value)
  ) {
    throw new Error('workflow_review_verdict_mismatch')
  }
  return {
    ...evidence,
    verdict: verdict.data,
    draftValue: draftValue.value,
    accepted: verdict.data.decision === 'accept'
  }
}
