import { translate } from '@/i18n/i18n'
import type {
  StudioKnowledgeApproval,
  StudioKnowledgeApprovalRequest,
  StudioKnowledgeProvider
} from '../../../../shared/studio-knowledge'
import { StudioKnowledgeReviewSchema } from '../../../../shared/studio-knowledge-approval'

/** Supply the native read owner to the canonical page; a read never creates an approval. */
export const studioKnowledgeProvider: StudioKnowledgeProvider = {
  read: async (input) => {
    const read = window.api?.studioKnowledge?.read
    return read ? read(input) : { ok: false, error: 'unavailable' }
  },
  loadDetail: async (knowledgeId) => {
    const detail = window.api?.studioKnowledge?.detail
    if (!detail) {
      throw new Error(
        translate(
          'agentStudio.knowledgeReviewBridge.ownerUnavailable',
          'The knowledge approval service is not ready.'
        )
      )
    }
    return detail({ knowledgeId })
  }
}

/** Adapt the canonical page's reviewed snapshot; a newer detail read cannot replace human review. */
export function knowledgeApprovalRequest(request: StudioKnowledgeApprovalRequest) {
  const source = request.sourceSnapshot
  if (!source) {
    throw new Error(
      translate(
        'agentStudio.knowledgeReviewBridge.snapshotRequired',
        'Open and review the original source before approving.'
      )
    )
  }
  if (
    source.id !== request.knowledgeId ||
    (request.sourceRevision &&
      source.source_revision &&
      request.sourceRevision !== source.source_revision)
  ) {
    throw new Error(
      translate(
        'agentStudio.knowledgeReviewBridge.sourceChanged',
        'The reviewed source has changed. Refresh and review it again.'
      )
    )
  }
  if (request.body !== undefined && request.body.trim().length === 0) {
    throw new Error(
      translate(
        'agentStudio.knowledgeReviewBridge.revisedBodyRequired',
        'Enter a non-empty revised body.'
      )
    )
  }
  const parsed = StudioKnowledgeReviewSchema.safeParse({
    knowledge: {
      knowledgeId: request.knowledgeId,
      sourceRevision: request.sourceRevision ?? source.source_revision,
      action: request.status,
      snapshot: { metadata: source.source_metadata, body: source.body },
      ...(request.body === undefined ? {} : { proposedBody: request.body })
    },
    decision: 'approve'
  })
  if (!parsed.success) {
    throw new Error(
      translate(
        'agentStudio.knowledgeReviewBridge.snapshotRequired',
        'Open and review the original source before approving.'
      )
    )
  }
  return parsed.data
}

export const requestStudioKnowledgeApproval: StudioKnowledgeApproval = async (request) => {
  const review = window.api?.studioKnowledge?.review
  if (!review) {
    throw new Error(
      translate(
        'agentStudio.knowledgeReviewBridge.ownerUnavailable',
        'The knowledge approval service is not ready.'
      )
    )
  }
  const result = await review(knowledgeApprovalRequest(request))
  if (!result.ok) {
    throw new Error(
      `${translate('agentStudio.dataPages.knowledge.submitFailed', 'Could not submit review')}: ${result.error}`
    )
  }
  if (result.applied) {
    return
  }
  const message =
    result.status === 'declined'
      ? translate('agentStudio.knowledgeReviewBridge.declined', 'The review was declined.')
      : result.status === 'expired'
        ? translate(
            'agentStudio.knowledgeReviewBridge.expired',
            'The review expired. Review the original again.'
          )
        : result.status === 'pending'
          ? translate(
              'agentStudio.knowledgeReviewBridge.pending',
              'The review is awaiting a decision.'
            )
          : translate(
              'agentStudio.knowledgeReviewBridge.notApplied',
              'The approval was recorded, but the requested knowledge state was not applied.'
            )
  throw new Error(`${message} ${result.approvalRef}`, { cause: result })
}
