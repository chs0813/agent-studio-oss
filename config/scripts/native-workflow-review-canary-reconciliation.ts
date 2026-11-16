import type { CollaborationKernelRepository } from '../../src/main/collaboration-kernel/collaboration-kernel-repository'
import type { WorkflowReviewIntentDispatcher } from '../../src/main/workflow/workflow-review-intent-dispatcher'
import type { WorkflowReviewExecutionReader } from '../../src/main/workflow/workflow-review-execution-reader'
import { reconcileCompletedWorkflowReviews } from '../../src/main/workflow/workflow-review-promotion-reconciliation'
import type { NativeSessionToolResult } from '../../src/shared/native-session-tool-types'

/** A final assistant claim never turns an explicitly rejected Room tool into acceptance. */
export function reviewCanaryToolFailure(result: NativeSessionToolResult): string | null {
  if (result.success) {
    return null
  }
  return /^room_[a-z_]+$/.test(result.text) ? result.text : 'canary_room_tool_rejected'
}

/** Mirrors the existing main owner's evidence callback; never retries a native turn. */
export function reviewCanaryEvidenceObserver(input: {
  kernel: CollaborationKernelRepository
  getAuthority: () => WorkflowReviewExecutionReader | undefined
  getDispatcher: () => WorkflowReviewIntentDispatcher | undefined
  onError: (code: string) => void
}) {
  return (workflowRunId?: string) => {
    const authority = input.getAuthority()
    const dispatcher = input.getDispatcher()
    if (!authority || !dispatcher) {
      return
    }
    try {
      for (const intent of input.kernel.listWorkflowReviewIntents()) {
        if (
          intent.workflowRunId &&
          ['claimed', 'uncertain'].includes(intent.status) &&
          authority.getExecutionIdentity(intent.workflowRunId)
        ) {
          dispatcher.reconcile(intent.intentId)
        }
      }
      const rejected = reconcileCompletedWorkflowReviews({
        kernel: input.kernel,
        authority,
        dispatcher,
        workflowRunId
      }).find((outcome) => outcome.status === 'rejected')
      if (rejected) {
        input.onError(rejected.error ?? 'workflow_review_promotion_rejected')
      }
    } catch {
      input.onError('workflow_review_promotion_unavailable')
    }
  }
}
