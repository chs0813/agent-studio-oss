import { createHash } from 'node:crypto'
import {
  StudioKnowledgeApprovalSchema,
  StudioKnowledgeReviewSchema,
  type StudioKnowledgeApproval,
  type StudioKnowledgeApprovalRead
} from '../../shared/studio-knowledge-approval'
import { ROOM_LOCAL_OPERATOR_ID } from '../../shared/room-v2-types'
import type { RoomV2Event } from '../../shared/room-v2-types'
import type { RoomV2Repository } from '../room-v2/room-v2-repository'
import {
  approvalRequestForAttention,
  isStudioApproval,
  studioApprovalDecisionId
} from './studio-approval-attention'

export function knowledgeApprovalBody(value: StudioKnowledgeApproval, approver = '用户'): string {
  return [
    `【待 ${approver} 批准 · 知识】${value.snapshot.metadata.title}`,
    `操作：${value.action === 'active' ? '正式生效' : '退役'}`,
    `原文件版本：${value.sourceRevision}`,
    '审核元数据：',
    JSON.stringify(value.snapshot.metadata, null, 2),
    '原文：',
    value.snapshot.body,
    ...(value.proposedBody === undefined ? [] : ['改写后批准的正文：', value.proposedBody])
  ].join('\n')
}

export function isOperatorKnowledgeRequest(event: RoomV2Event): boolean {
  return (
    event.knowledgeApprovalOrigin === 'operator-review' &&
    event.actor.kind === 'operator' &&
    event.actor.id === ROOM_LOCAL_OPERATOR_ID &&
    Boolean(event.knowledgeApproval) &&
    !event.targetAgentIds?.length
  )
}

export function operatorKnowledgeRequest(
  roomId: string,
  input: unknown,
  decision: 'approve' | 'decline'
) {
  const knowledge = StudioKnowledgeApprovalSchema.parse(input)
  const intent = StudioKnowledgeReviewSchema.shape.decision.parse(decision)
  const digest = createHash('sha256').update(JSON.stringify(knowledge)).digest('hex').slice(0, 32)
  return {
    key: `operator-knowledge:${roomId}:${intent}:${digest}`,
    input: {
      category: 'knowledge' as const,
      title: knowledge.snapshot.metadata.title,
      detail: '用户在知识页审核原始知识快照',
      knowledge
    }
  }
}

export function readStudioKnowledgeApprovalDecision(
  repository: Pick<RoomV2Repository, 'listAttentionItems' | 'getEventById'>,
  roomId: string,
  attentionId: string,
  now = new Date()
): StudioKnowledgeApprovalRead {
  const item = repository.listAttentionItems(roomId).find((entry) => entry.id === attentionId)
  if (!item || !isStudioApproval(item.id)) {
    return { ok: false, reason: 'not_found' }
  }
  const original = approvalRequestForAttention(repository, item)
  const parsed = StudioKnowledgeApprovalSchema.safeParse(original?.knowledgeApproval)
  if (!original || !parsed.success) {
    return { ok: false, reason: 'not_found' }
  }
  if (
    item.category !== 'approval_required' ||
    !original.id.startsWith('room-approval-request-') ||
    item.id !==
      `studio-approval-${createHash('sha256').update(original.id).digest('hex').slice(0, 32)}` ||
    original.roomId !== roomId ||
    original.sourceRef?.kind !== 'approval' ||
    original.sourceRef.id !== original.id ||
    (original.knowledgeApprovalOrigin
      ? !isOperatorKnowledgeRequest(original)
      : original.actor.kind !== 'agent')
  ) {
    return { ok: false, reason: 'source_mismatch' }
  }
  const request = {
    eventId: original.id,
    roomId,
    createdAt: original.createdAt,
    ...(original.approvalRecord?.route.expiresAt
      ? { expiresAt: original.approvalRecord.route.expiresAt }
      : {}),
    knowledge: parsed.data
  }
  const decision = repository.getEventById(roomId, studioApprovalDecisionId(attentionId))
  const expired = original.approvalRecord?.route.expiresAt
  if (
    (expired && new Date(expired) <= now) ||
    (decision?.actor.kind === 'system' && decision.actor.id === 'studio:approval-timeout')
  ) {
    return { ok: true, status: 'expired', request }
  }
  if (!decision) {
    return item.status === 'resolved'
      ? { ok: false, reason: 'source_mismatch' }
      : { ok: true, status: 'pending', request }
  }
  const action = decision.sourceRef?.id
  const approved = action === `approve:${attentionId}`
  if (
    decision.causationId !== original.id ||
    decision.roomId !== roomId ||
    decision.correlationId !== original.correlationId ||
    decision.sourceRef?.kind !== 'approval' ||
    (!approved && action !== `decline:${attentionId}`) ||
    Date.parse(decision.createdAt) < Date.parse(original.createdAt)
  ) {
    return { ok: false, reason: 'source_mismatch' }
  }
  if (decision.actor.kind !== 'operator' || decision.actor.id !== ROOM_LOCAL_OPERATOR_ID) {
    return { ok: false, reason: 'operator_decision_required' }
  }
  return {
    ok: true,
    status: approved ? 'approved' : 'declined',
    request,
    decision: {
      eventId: decision.id,
      createdAt: decision.createdAt,
      actor: decision.actor,
      decision: approved ? 'approve' : 'decline'
    }
  }
}
