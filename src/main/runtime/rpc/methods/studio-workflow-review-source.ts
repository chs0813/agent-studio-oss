import { WorkflowReviewContractIdRequestSchema } from '../../../../shared/agent-studio/workflow-review-contract'
import type { WorkflowReviewSourceRead } from '../../../../shared/agent-studio/workflow-review-source-read'
import { defineMethod, type RpcContext } from '../core'

export function readStudioWorkflowReviewSourceForClient(
  contractId: string,
  context: Pick<RpcContext, 'clientKind' | 'readStudioWorkflowReviewSource'>
): WorkflowReviewSourceRead {
  if (context.clientKind === 'mobile') {
    return { ok: false, reason: 'runtime_scope_required' }
  }
  if (!context.readStudioWorkflowReviewSource) {
    return { ok: false, reason: 'studio_owner_unavailable' }
  }
  return context.readStudioWorkflowReviewSource(contractId)
}

export const STUDIO_WORKFLOW_REVIEW_SOURCE_METHODS = [
  defineMethod({
    name: 'studio.workflowReview.readAcceptedArtifact',
    params: WorkflowReviewContractIdRequestSchema,
    handler: ({ contractId }, context) =>
      readStudioWorkflowReviewSourceForClient(contractId, context)
  })
]
