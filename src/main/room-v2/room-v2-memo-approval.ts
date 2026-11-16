import type { RoomV2Event } from '../../shared/room-v2-types'
import type { StudioRoomApprovalExecution } from '../../shared/studio-room-approval-execution'
import { DECISION_MEMO_DECLINED_PREFIX } from '../../shared/studio-decision-memo'
import type { RoomV2Repository } from './room-v2-repository'
import type { StudioTicketService } from '../studio-tickets/studio-ticket-service'
import type { StudioApprovalQueue } from '../studio-messaging/studio-approval-queue'
import { studioApprovalDecisionId } from '../studio-messaging/studio-approval-decisions'
import { approveDecisionMemo, readDecisionMemo } from './room-v2-decision-memo'
import { stable } from './room-v2-native-delivery-records'

export type StudioMemoTicketOwner = Pick<StudioTicketService, 'openFromMemo'> &
  Partial<Pick<StudioTicketService, 'requests'>>

/** The original memo/ticket owners execute only a durable WP16 decision. */
export function registerDecisionMemoApprovals(
  repository: RoomV2Repository,
  tickets: () => StudioMemoTicketOwner | null,
  approvals: StudioApprovalQueue
): () => void {
  const hold = (request: RoomV2Event) => {
    const item = repository
      .listAttentionItems(request.roomId)
      .find((item) => item.source.id === request.id)
    if (item) {
      repository.putAttentionItem({
        ...item,
        category: 'human_required',
        status: 'open',
        updatedAt: new Date().toISOString()
      })
    }
  }
  const record = (
    request: RoomV2Event,
    decision: RoomV2Event,
    state: StudioRoomApprovalExecution['state']
  ) => {
    const action = request.decisionMemoAction
    if (!action) {
      throw new Error('studio_decision_memo_action_missing')
    }
    const id = `${request.id}:${state === 'claimed' ? 'memo-claim' : 'memo-result'}`
    return repository.appendEvent({
      schemaVersion: 2,
      id,
      idempotencyKey: id,
      roomId: request.roomId,
      type: 'system',
      actor: { kind: 'system', id: 'studio:decision-memo' },
      correlationId: request.id,
      causationId: decision.id,
      decisionMemoExecution: {
        schemaVersion: 1,
        requestId: request.id,
        replyId: action.replyId,
        decisionId: decision.id,
        state
      },
      body:
        state === 'returned'
          ? '原备忘录处理器已返回，业务状态以原工单为准。'
          : state === 'claimed'
            ? '原备忘录处理器开始执行。'
            : state === 'not_started'
              ? '备忘录工作项未执行。'
              : '备忘录执行结果不明，请核对原记录，不要重放。',
      createdAt: new Date().toISOString()
    }).replayed
  }
  const apply = (request: RoomV2Event, decision: RoomV2Event, outcome: 'approve' | 'decline') => {
    const action = request.decisionMemoAction
    if (!action || repository.getEventById(request.roomId, `${request.id}:memo-result`)) {
      return
    }
    let claimed = false
    try {
      if (repository.getEventById(request.roomId, `${request.id}:memo-claim`)) {
        claimed = true
        throw new Error('studio_decision_memo_original_execution_unverifiable')
      }
      if (outcome === 'decline') {
        const id = stable('room-memo-declined', action.replyId)
        repository.appendEvent({
          schemaVersion: 2,
          id,
          idempotencyKey: id,
          roomId: request.roomId,
          type: 'system',
          actor: decision.actor,
          correlationId: request.id,
          causationId: decision.id,
          body: `${DECISION_MEMO_DECLINED_PREFIX}${action.replyId}`,
          createdAt: new Date().toISOString()
        })
        record(request, decision, 'not_started')
        return
      }
      const owner = tickets()
      if (!owner) {
        return
      }
      const target = { roomId: request.roomId, eventId: action.replyId }
      const source = readDecisionMemo(repository, target)
      if (source.request.id !== action.summaryRequestId) {
        throw new Error('studio_decision_memo_source_changed')
      }
      const start = source.request.sourceRef
        ? repository.getEventById(request.roomId, source.request.sourceRef.id)
        : null
      if (start?.sourceRef?.kind === 'proposal' && !owner.requests) {
        return
      }
      claimed = true
      if (record(request, decision, 'claimed')) {
        throw new Error('studio_decision_memo_claim_exists')
      }
      const approved = approveDecisionMemo(repository, target, new Date(), {
        approvalEvent: decision
      })
      owner.openFromMemo({ ...target, ...approved })
      if (approved.proposalTicketId) {
        owner.requests?.settleProposal(approved.proposalTicketId, approved.memo.conclusion)
      }
      record(request, decision, 'returned')
    } catch {
      try {
        record(request, decision, claimed ? 'unverifiable' : 'not_started')
      } catch {
        console.warn('[studio-approvals] memo execution receipt requires review')
      }
      hold(request)
    }
  }
  return approvals.registerDecisionMemoOwner(
    apply,
    () => {
      for (const room of repository.listRooms().filter((room) => room.status === 'active')) {
        for (const item of repository.listRoomApprovalRecovery(room.id, 'memo')) {
          const request = repository.getEventById(room.id, item.source.id)
          const decision = repository.getEventById(room.id, studioApprovalDecisionId(item.id))
          const outcome = approvals.decision(room.id, item.id)
          if (request && decision && outcome) {
            apply(request, decision, outcome)
          }
        }
      }
    },
    (request, agentId) => {
      const action = request.decisionMemoAction
      if (!action) {
        return false
      }
      try {
        const source = readDecisionMemo(repository, {
          roomId: request.roomId,
          eventId: action.replyId
        })
        return (
          source.request.id === action.summaryRequestId &&
          source.request.discussionDecision?.reviewerAgentId === agentId &&
          !source.memo.approval.needsOperator
        )
      } catch {
        return false
      }
    }
  )
}

/** Existing UI/native approval entrances delegate the decision to the original queue. */
export function decideDecisionMemo(
  repository: RoomV2Repository,
  approvals: StudioApprovalQueue,
  target: { roomId: string; eventId: string },
  agentId?: string
): void {
  const { reply } = readDecisionMemo(repository, target)
  const entry = approvals.requestDecisionMemo(reply)
  approvals.decide(
    { roomId: target.roomId, attentionId: entry.attentionId, decision: 'approve' },
    agentId
  )
  const item = repository
    .listAttentionItems(target.roomId)
    .find((item) => item.id === entry.attentionId)
  const result = item
    ? repository.getEventById(target.roomId, `${item.source.id}:memo-result`)
    : null
  if (approvals.decision(target.roomId, entry.attentionId) !== 'approve') {
    throw new Error('studio_decision_memo_declined')
  }
  if (result?.decisionMemoExecution?.state !== 'returned') {
    throw new Error('studio_decision_memo_execution_requires_review')
  }
}
