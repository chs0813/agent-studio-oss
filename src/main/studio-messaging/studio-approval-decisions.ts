import { activateApprovalPlan } from './studio-approval-plan'
import * as connectors from './studio-claude-ai-connectors-approval'
import {
  isOperatorExternalWritebackRequest,
  guardExternalWritebackDecision
} from './studio-external-writeback-source'
import { isOperatorKnowledgeRequest } from './studio-knowledge-approval'
import { StudioApprovalDecisionSchema } from '../../shared/studio-approval'
import { ROOM_LOCAL_OPERATOR_ID } from '../../shared/room-v2-types'
import type { StudioApprovalDependencies } from './studio-approval-dependencies'
import { canAgentDecideApproval } from './studio-approval-agent-authority'
import { ORIGINAL_EXECUTION_REVIEW_HINT } from './studio-approval-status-note'

export { studioApprovalDecisionId } from './studio-approval-attention'
export { isStudioApproval } from './studio-approval-attention'
import {
  studioApprovalHash as hash,
  approvalRequestForAttention,
  studioApprovalDecisionId,
  reconcileDecidedAttention
} from './studio-approval-attention'

export class StudioApprovalDecisions {
  private readonly now: () => Date
  constructor(private readonly deps: StudioApprovalDependencies) {
    this.now = deps.now ?? (() => new Date())
  }

  /** The operator's answer: resolves the request and tells the requester, which wakes it. */
  decide(input: unknown, byAgentId?: string, expired = false): 'applied' | 'already_handled' {
    return this.apply(input, byAgentId, expired, false)
  }

  decidePolicy(input: unknown): 'applied' | 'already_handled' {
    return this.apply(input, undefined, false, true)
  }

  reconcile(): void {
    reconcileDecidedAttention(this.deps.repository, (roomId, attentionId) =>
      this.decision(roomId, attentionId)
    )
  }

  private apply(
    input: unknown,
    byAgentId: string | undefined,
    expired: boolean,
    automatic: boolean
  ): 'applied' | 'already_handled' {
    const { roomId, attentionId, decision, note } = StudioApprovalDecisionSchema.parse(input)
    if (decision === 'revoke') {
      throw new Error('studio_approval_plan_revoke_owner_required')
    }
    const item = this.deps.repository
      .listAttentionItems(roomId)
      .find(
        (entry) =>
          entry.id === attentionId && !!approvalRequestForAttention(this.deps.repository, entry)
      )
    if (!item) {
      throw new Error('studio_approval_not_found')
    }
    const request = approvalRequestForAttention(this.deps.repository, item)
    if (
      !request ||
      (request.actor.kind !== 'agent' &&
        !isOperatorKnowledgeRequest(request) &&
        !isOperatorExternalWritebackRequest(request))
    ) {
      throw new Error('studio_approval_not_found')
    }
    if (request.knowledgeApproval && decision === 'approve' && (byAgentId || automatic)) {
      throw new Error('studio_knowledge_operator_required')
    }
    guardExternalWritebackDecision(request, this.deps, { byAgentId, automatic, decision })
    if (
      (request.permissionAction ||
        request.roomMentionAction ||
        request.decisionMemoAction ||
        request.ticketApprovalAction) &&
      item.category === 'human_required'
    ) {
      throw new Error(ORIGINAL_EXECUTION_REVIEW_HINT)
    }
    const record =
      item.status === 'open' && !this.decision(roomId, attentionId)
        ? this.deps.policy?.refresh(request, { roomId, attentionId })
        : this.deps.policy?.latest(request)
    if (record?.route.mode === 'forbidden' && decision === 'approve') {
      throw new Error('studio_approval_policy_decision_denied')
    }
    if (
      automatic &&
      !(
        record &&
        ((record.route.mode === 'auto' && decision === 'approve') ||
          (record.route.mode === 'forbidden' && decision === 'decline'))
      )
    ) {
      throw new Error('studio_approval_policy_decision_denied')
    }
    if (byAgentId && !canAgentDecideApproval(this.deps, request, record, byAgentId)) {
      throw new Error('studio_discussion_reviewer_denied')
    }
    if (item.status === 'resolved' || this.decision(roomId, attentionId)) {
      return 'already_handled'
    }
    if (request.workflowApprovalAction) {
      readWorkflowApprovalSource(request.workflowApprovalAction, this.deps)
    }
    if (request.workflowApprovalAction && !this.deps.workflowApprovalDecided) {
      throw new Error('studio_workflow_approval_owner_unavailable')
    }
    if (request.roomMentionAction && decision === 'approve' && !this.deps.roomMentionDecided) {
      throw new Error('room_mention_approval_owner_unavailable')
    }
    if (request.decisionMemoAction && decision === 'approve' && !this.deps.decisionMemoDecided) {
      throw new Error('studio_decision_memo_owner_unavailable')
    }
    if (
      request.ticketApprovalAction &&
      decision === 'approve' &&
      !this.deps.ticketApprovalDecided
    ) {
      throw new Error('studio_ticket_approval_owner_unavailable')
    }
    if (decision === 'escalate') {
      if (!byAgentId || !record || !this.deps.policy) {
        throw new Error('studio_approval_escalation_unavailable')
      }
      this.deps.policy.escalate(request, { roomId, attentionId })
      return 'applied'
    }
    if (
      request.executionReviewAction &&
      decision === 'approve' &&
      !this.deps.executionReviewDecided
    ) {
      throw new Error('studio_execution_review_owner_unavailable')
    }
    const at = this.now().toISOString()
    if (
      decision === 'approve' &&
      request.discussionExtension &&
      request.discussionExtension.expiresAt <= at
    ) {
      return this.decide(
        { roomId, attentionId, decision: 'decline', note: '讨论加轮申请已超时' },
        undefined,
        true
      )
    }
    const title = (request.body ?? '').split('\n')[0] ?? ''
    const id = studioApprovalDecisionId(item.id)
    const { event, replayed } = this.deps.repository.appendEvent({
      schemaVersion: 2,
      id,
      idempotencyKey: id,
      roomId,
      type: 'message',
      actor: expired
        ? { kind: 'system', id: 'studio:approval-timeout' }
        : automatic
          ? { kind: 'system', id: 'studio:approval-policy' }
          : byAgentId
            ? { kind: 'agent', id: byAgentId }
            : { kind: 'operator', id: ROOM_LOCAL_OPERATOR_ID },
      ...(isOperatorKnowledgeRequest(request) || isOperatorExternalWritebackRequest(request)
        ? {}
        : { targetAgentIds: [request.actor.id] }),
      intentHash: `approval-decision-intent-${hash(id)}`,
      correlationId: request.correlationId,
      causationId: request.id,
      sourceRef: { kind: 'approval', id: `${decision}:${item.id}` },
      ...connectors.decisionFields(request, decision, byAgentId, at, this.deps),
      ...(record
        ? {
            approvalRecord: {
              ...record,
              decision,
              decisionNote: note,
              decidedBy: expired
                ? 'system:timeout'
                : automatic
                  ? 'auto'
                  : byAgentId
                    ? `agent:${byAgentId}`
                    : 'operator'
            }
          }
        : {}),
      body: [
        expired
          ? `申请超时，未获批准：${title}`
          : automatic
            ? `${decision === 'approve' ? '策略自动批准' : '策略禁止'}：${title}`
            : decision === 'approve'
              ? `${byAgentId ? '上一级' : '用户'}已批准：${title}`
              : `${byAgentId ? '上一级' : '用户'}没有批准：${title}`,
        ...(note ? [`说明：${note}`] : []),
        request.executionReviewAction
          ? '[只核对原 owner 的记录；禁止重发原消息、任务或创建新尝试]'
          : decision === 'approve'
            ? '[可以按申请的内容执行]'
            : '[不要执行这件事]'
      ].join('\n'),
      createdAt: at
    })
    if (!request.executionReviewAction) {
      this.deps.repository.putAttentionItem({ ...item, status: 'resolved', updatedAt: at })
    }
    this.deps.policy?.releaseForward(request)
    if (replayed) {
      return 'already_handled'
    }
    this.deps.repository.runtimeEvents?.append({
      kind: 'approval',
      objectId: item.id,
      roomId,
      agentId: request.actor.id,
      at,
      state: expired ? 'expired' : decision === 'approve' ? 'approved' : 'declined',
      level: 'info'
    })
    activateApprovalPlan(this.deps, request, item.id, event)
    if (request.externalWritebackAction) {
      this.deps.externalWritebackDecided?.(request, event, decision)
    } else if (
      request.executionReviewAction ||
      request.recoveryReference ||
      request.attentionReview
    ) {
      this.deps.executionReviewDecided?.(request, event, decision)
    } else if (request.roomMentionAction) {
      this.deps.roomMentionDecided?.(request, event, decision)
    } else if (request.decisionMemoAction) {
      this.deps.decisionMemoDecided?.(request, event, decision)
    } else if (request.workflowApprovalAction) {
      this.deps.workflowApprovalDecided?.(request, event, decision)
    } else if (request.ticketApprovalAction) {
      this.deps.ticketApprovalDecided?.(request, event, decision)
    } else if (request.discussionExtension) {
      this.deps.discussionDecided?.(request, event, decision)
    } else if (!automatic && !request.permissionAction && !isOperatorKnowledgeRequest(request)) {
      void this.deps.deliver(event, request.actor.id).catch(() => undefined)
    }
    return 'applied'
  }

  decision(roomId: string, attentionId: string): 'approve' | 'decline' | null {
    const event = this.deps.repository.getEventById(roomId, studioApprovalDecisionId(attentionId))
    if (!event) {
      return null
    }
    const request = event.causationId
      ? this.deps.repository.getEventById(roomId, event.causationId)
      : null
    const record = event.approvalRecord
    const recordedDecision =
      record &&
      request?.approvalRecord &&
      record.requestId === request.id &&
      record.requesterId === request.actor.id &&
      ((event.actor.kind === 'agent' &&
        record.route.mode === 'superior' &&
        event.actor.id === record.route.approverId &&
        record.decidedBy === `agent:${event.actor.id}` &&
        record.requesterId !== event.actor.id) ||
        (event.actor.kind === 'system' &&
          event.actor.id === 'studio:approval-policy' &&
          record.decidedBy === 'auto' &&
          ((record.route.mode === 'auto' && record.decision === 'approve') ||
            (record.route.mode === 'forbidden' && record.decision === 'decline'))) ||
        (event.actor.kind === 'system' &&
          event.actor.id === 'studio:approval-timeout' &&
          record.decidedBy === 'system:timeout' &&
          record.decision === 'decline'))
    if (
      event.actor.kind !== 'operator' &&
      !recordedDecision &&
      !(
        request?.discussionExtension &&
        ((event.actor.kind === 'agent' &&
          event.actor.id === request.discussionExtension.reviewerAgentId) ||
          (event.actor.kind === 'system' &&
            event.actor.id === 'studio:approval-timeout' &&
            request.discussionExtension.expiresAt <= event.createdAt))
      )
    ) {
      return null
    }
    return event.sourceRef?.id === `approve:${attentionId}`
      ? 'approve'
      : event.sourceRef?.id === `decline:${attentionId}`
        ? 'decline'
        : null
  }
}
import { readWorkflowApprovalSource } from './studio-workflow-approval-source'
