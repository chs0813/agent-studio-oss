import type { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import type { WorkflowReviewExecutionReader } from './workflow-review-execution-reader'
import type { WorkflowReviewIntentDispatcher } from './workflow-review-intent-dispatcher'

export type WorkflowReviewPromotionOutcome = {
  intentId: string
  workflowRunId: string
  status: 'promoted' | 'replayed' | 'rejected'
  error?: string
}

/** Re-read completed durable evidence only. Never dispatch, resume or repair uncertain intents. */
export function reconcileCompletedWorkflowReviews(input: {
  kernel: Pick<CollaborationKernelRepository, 'listWorkflowReviewIntents'>
  authority: Pick<WorkflowReviewExecutionReader, 'get'>
  dispatcher: Pick<WorkflowReviewIntentDispatcher, 'promote'>
  workflowRunId?: string
}): WorkflowReviewPromotionOutcome[] {
  const outcomes: WorkflowReviewPromotionOutcome[] = []
  for (const intent of input.kernel.listWorkflowReviewIntents()) {
    if (
      intent.status !== 'dispatched' ||
      !intent.workflowRunId ||
      (input.workflowRunId !== undefined && intent.workflowRunId !== input.workflowRunId)
    ) {
      continue
    }
    const identity = { intentId: intent.intentId, workflowRunId: intent.workflowRunId }
    try {
      if (input.authority.get(intent.workflowRunId)?.status !== 'completed') {
        continue
      }
      const result = input.dispatcher.promote(intent.intentId)
      outcomes.push({ ...identity, status: result.replayed ? 'replayed' : 'promoted' })
    } catch (error) {
      // Provider content and arbitrary exception messages must not enter diagnostics.
      const code =
        error instanceof Error && /^workflow_review_[a-z_]+$/.test(error.message)
          ? error.message
          : 'workflow_review_promotion_reconciliation_failed'
      outcomes.push({ ...identity, status: 'rejected', error: code })
    }
  }
  return outcomes
}
