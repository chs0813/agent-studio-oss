import { StudioKnowledgeReviewSchema } from '../../shared/studio-knowledge-approval'
export { StudioKnowledgeReviewSchema } from '../../shared/studio-knowledge-approval'
import type { StudioKnowledgeReviewResponse } from '../../shared/studio-knowledge-api'
import { RoomV2ProductService } from '../room-v2/room-v2-product-service'
import type { RoomV2Repository } from '../room-v2/room-v2-repository'
import { studioApprovalsFor } from '../studio-messaging/studio-approval-runtime'
import { readStudioKnowledgeApprovalDecision } from '../studio-messaging/studio-knowledge-approval'
import type { EvolveCommandClient } from './evolve-command-client'

/** Record the operator's request and decision in WP16 before Evolve verifies and consumes it. */
export class StudioKnowledgeOperatorReview {
  constructor(
    private readonly repository: RoomV2Repository,
    private readonly evolve: Pick<EvolveCommandClient, 'applyReviewedStatus'>
  ) {}

  async review(input: unknown): Promise<StudioKnowledgeReviewResponse> {
    const request = StudioKnowledgeReviewSchema.parse(input)
    const product = new RoomV2ProductService(this.repository, { listAgents: () => [] })
    const room = product.createRoom({
      title: '知识审核',
      goal: '保留用户在知识页对原始知识快照的审核记录',
      defaultPolicy: 'mention_only',
      memberAgentIds: [],
      idempotencyKey: 'studio:knowledge-governance:v1'
    })
    const queue = studioApprovalsFor(this.repository)
    const entry = queue.requestKnowledgeOperator(room.room.id, request.knowledge, request.decision)
    queue.decide({
      roomId: entry.roomId,
      attentionId: entry.attentionId,
      decision: request.decision,
      ...(request.reason ? { note: request.reason } : {})
    })
    const proof = readStudioKnowledgeApprovalDecision(
      this.repository,
      entry.roomId,
      entry.attentionId
    )
    const approvalRef = `studio://approval/${encodeURIComponent(entry.roomId)}/${encodeURIComponent(entry.attentionId)}`
    if (!proof.ok) {
      return { ok: false, error: proof.reason }
    }
    if (proof.status !== 'approved') {
      return { ok: true, approvalRef, status: proof.status, applied: false, result: null }
    }
    if (request.decision !== 'approve') {
      return { ok: false, error: 'decision_conflict' }
    }
    const result = await this.evolve.applyReviewedStatus({
      knowledge_id: request.knowledge.knowledgeId,
      status: request.knowledge.action,
      approval_ref: approvalRef,
      decided_by: 'user',
      ...(request.knowledge.proposedBody === undefined
        ? {}
        : { body: request.knowledge.proposedBody })
    })
    const applied =
      result.ok &&
      result.result.id === request.knowledge.knowledgeId &&
      result.result.status === request.knowledge.action
    return { ok: true, approvalRef, status: 'approved', applied, result }
  }
}
