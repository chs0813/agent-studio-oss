import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { isOperatorOnlyApprovalKind } from '../../shared/studio-approval-policy'
import type { RoomV2Event } from '../../shared/room-v2-types'
import type { StudioApprovalDependencies } from './studio-approval-dependencies'
import type { StudioExecutionReviews } from './studio-execution-reviews'
import { studioApprovalAttentionId, studioApprovalRequestId } from './studio-approval-attention'
import { studioApprovalEntry } from './studio-approval-original-source'
import { recoveryMessageExcerpt } from './studio-recovery-copy'
import { nativeActionApprovalKind } from './studio-native-action-approval'
import { isOperatorKnowledgeRequest } from './studio-knowledge-approval'

const sourceHash = (event: RoomV2Event) =>
  createHash('sha256').update(JSON.stringify(event)).digest('hex')
/** Status handling is a fresh decision, never permission to replay the original business action. */
export function requestAttentionHandling(
  deps: StudioApprovalDependencies,
  roomId: string,
  originalId: string
) {
  const original = deps.repository.getAttentionItem(roomId, originalId)
  if (
    original?.category !== 'human_required' ||
    original.status !== 'open' ||
    original.source.kind !== 'event' ||
    !deps.policy
  ) {
    return
  }
  const source = deps.repository.getEventById(roomId, original.source.id)
  if (!source || source.recoveryReference || source.attentionReview) {
    return
  }
  const reference = { attentionId: originalId, sourceId: source.id, sourceHash: sourceHash(source) }
  const key = `attention-handling:${originalId}`
  const requestId = studioApprovalRequestId(key)
  const attentionId = studioApprovalAttentionId(key)
  let request = deps.repository.getEventById(roomId, requestId)
  const fresh = !request
  if (request && !isDeepStrictEqual(request.attentionReview, reference)) {
    throw new Error('studio_attention_recovery_source_changed')
  }
  if (!request) {
    const kind = source.permissionAction
      ? nativeActionApprovalKind(source.permissionAction.permissionId)
      : source.approvalRecord?.kind
    const sensitive =
      (kind && isOperatorOnlyApprovalKind(kind)) ||
      isOperatorKnowledgeRequest(source) ||
      !!source.externalWritebackAction ||
      source.permissionAction?.approvalOperatorOnly === true
    const requester =
      source.actor.kind === 'agent' || !source.subjectAgentId
        ? source.actor
        : { kind: 'agent' as const, id: source.subjectAgentId }
    const record = deps.policy.prepare({
      category: 'human_required',
      agentId: requester.id,
      roomId,
      requestId,
      operatorOnly: sensitive
    })
    const approver = record.route.approverId
      ? (deps.describeAgent(record.route.approverId) ?? record.route.approverId)
      : '用户'
    request = deps.repository.appendEvent({
      schemaVersion: 2,
      id: requestId,
      idempotencyKey: requestId,
      roomId,
      type: 'approval',
      actor: requester,
      correlationId: originalId,
      causationId: source.id,
      approvalRecord: record,
      attentionReview: reference,
      body: `【待 ${approver} 处理 · 原事项核查】${deps.describeAgent(requester.id) ?? '成员'} 的一项待办已无人跟进：${recoveryMessageExcerpt({ text: source.body }) ?? '原事项'}\n批准只表示接手并关闭这条提醒，不会执行或重试原操作；原结果仍以原负责方的记录为准。需要别人处理时可上交。`,
      createdAt: (deps.now?.() ?? new Date()).toISOString()
    }).event
  }
  const at = (deps.now?.() ?? new Date()).toISOString()
  const attention =
    deps.repository.getAttentionItem(roomId, attentionId) ??
    deps.repository.putAttentionItem({
      schemaVersion: 2,
      id: attentionId,
      roomId,
      source: { kind: 'event', id: request.id },
      category: 'approval_required',
      status: 'open',
      createdAt: at,
      updatedAt: at
    })
  if (original.recoveryRequestId !== request.id) {
    deps.repository.putAttentionItem({ ...original, recoveryRequestId: request.id })
  }
  const entry = studioApprovalEntry(
    deps,
    attentionId,
    roomId,
    request,
    attention.status,
    attention.createdAt
  )
  if (fresh && request.approvalRecord) {
    deps.policy.forward(request, entry, request.approvalRecord)
  }
  return entry
}

/** Acknowledge only the original reminder; execution claims and native fences remain untouched. */
export function performAttentionResolution(
  deps: ConstructorParameters<typeof StudioExecutionReviews>[0],
  request: RoomV2Event,
  decision: RoomV2Event
) {
  const reference = request.attentionReview
  if (!reference) {
    return
  }
  const resultId = `${request.id}:attention-result`
  if (deps.repository.getEventById(request.roomId, resultId)) {
    return
  }
  let summary = '未关闭原提醒；继续由原负责方核实。'
  try {
    const handling = deps.repository
      .listAttentionItems(request.roomId)
      .find((item) => item.source.kind === 'event' && item.source.id === request.id)
    const original = deps.repository.getAttentionItem(request.roomId, reference.attentionId)
    const source =
      original?.source.kind === 'event'
        ? deps.repository.getEventById(request.roomId, original.source.id)
        : null
    if (
      !handling ||
      !original ||
      !source ||
      source.id !== reference.sourceId ||
      sourceHash(source) !== reference.sourceHash ||
      !isDeepStrictEqual(deps.repository.getEventById(request.roomId, decision.id), decision) ||
      decision.causationId !== request.id ||
      decision.approvalRecord?.requestId !== request.id ||
      decision.approvalRecord.kind !== 'human_required'
    ) {
      throw new Error('studio_attention_recovery_source_changed')
    }
    if (decision.actor.kind !== 'agent' && decision.actor.kind !== 'operator') {
      throw new Error('studio_attention_recovery_decision_denied')
    }
    if (
      decision.actor.kind === 'agent' &&
      !deps.approvals.canDecide(request.roomId, handling.id, decision.actor.id)
    ) {
      throw new Error('studio_attention_recovery_decider_changed')
    }
    if (decision.approvalRecord.decision === 'approve' && original.status === 'open') {
      const at = new Date().toISOString()
      deps.repository.putAttentionItem({
        ...original,
        status: 'resolved',
        updatedAt: at,
        recoveryResolution: {
          decision: 'abandon',
          executionState: 'unverifiable',
          released: false,
          actor: decision.actor,
          decidedAt: at,
          note: `仅关闭提醒，不重做原操作；原决定：${decision.id}`
        }
      })
      summary = '负责人已接手原记录；原提醒已关闭。没有重发、重做原业务操作，也没有解除原执行围栏。'
    }
  } catch (error) {
    const code =
      error instanceof Error && /^studio_[a-z0-9_]+$/.test(error.message)
        ? error.message
        : 'studio_attention_recovery_unverifiable'
    summary = `未能关闭原提醒：${code}。原执行未改，不重试。`
  }
  deps.repository.appendEvent({
    schemaVersion: 2,
    id: resultId,
    idempotencyKey: resultId,
    roomId: request.roomId,
    type: 'system',
    actor: decision.actor,
    correlationId: reference.attentionId,
    causationId: decision.id,
    body: summary,
    createdAt: new Date().toISOString()
  })
}

/** Withdraw only this resolved recovery decision; the original execution owner already settled it. */
export function closeResolvedHandling(
  deps: StudioApprovalDependencies,
  request: RoomV2Event,
  summary: string
) {
  if (
    (!request.recoveryReference && !request.attentionReview) ||
    !isDeepStrictEqual(deps.repository.getEventById(request.roomId, request.id), request)
  ) {
    throw new Error('studio_recovery_source_changed')
  }
  const attention = deps.repository
    .listAttentionItems(request.roomId, 'open')
    .find((item) => item.source.kind === 'event' && item.source.id === request.id)
  const at = (deps.now?.() ?? new Date()).toISOString()
  if (attention) {
    deps.repository.putAttentionItem({ ...attention, status: 'resolved', updatedAt: at })
  }
  deps.policy?.releaseForward(request)
  const id = `${request.id}:${request.recoveryReference ? 'recovery-result' : 'attention-result'}`
  if (!deps.repository.getEventById(request.roomId, id)) {
    deps.repository.appendEvent({
      schemaVersion: 2,
      id,
      idempotencyKey: id,
      roomId: request.roomId,
      type: 'system',
      actor: { kind: 'system', id: 'studio-recovery' },
      correlationId: request.correlationId,
      causationId: request.id,
      sourceRef: { kind: 'approval', id: request.id },
      body: summary,
      createdAt: at
    })
  }
}
