import type { StudioTicketStore } from '../collaboration-kernel/studio-ticket-store'
import type { StudioTicketApprovalExecution } from '../../shared/studio-ticket-approval-action'
import type { RoomV2Event } from '../../shared/room-v2-types'
import { HireDecisionSchema, type StudioTicket } from '../../shared/studio-ticket'
import type { RoomV2Repository } from '../room-v2/room-v2-repository'
import { ticketApprovalSourceHash } from './studio-ticket-approval-source'

/** A stored WP16 decision, not a claimed reviewer identity, authorizes the original effect. */
export function approvedTicketDecision(
  reader: Partial<Pick<RoomV2Repository, 'getEventById'>>,
  ticket: StudioTicket,
  candidate: RoomV2Event
) {
  const decision = reader.getEventById?.(candidate.roomId, candidate.id)
  const record = decision?.approvalRecord
  const request = record ? reader.getEventById?.(candidate.roomId, record.requestId) : null
  const action = request?.ticketApprovalAction
  if (ticket.approvalOwner !== 'wp16') {
    throw new Error('studio_ticket_original_execution_review_required')
  }
  if (
    !decision ||
    JSON.stringify(decision) !== JSON.stringify(candidate) ||
    record?.kind !== 'hiring' ||
    (record.decision !== 'approve' && record.decision !== 'decline') ||
    decision.causationId !== request?.id ||
    action?.ticketId !== ticket.ticketId ||
    action.kind !== ticket.kind ||
    action.sourceHash !== ticketApprovalSourceHash(ticket)
  ) {
    throw new Error('studio_ticket_approval_reference_invalid')
  }
  return {
    actor: decision.actor,
    decision: HireDecisionSchema.parse({
      ticketId: ticket.ticketId,
      approve: record.decision === 'approve',
      note: record.decisionNote ?? ''
    })
  }
}

export function ticketApprovalActorLabel(
  actor: RoomV2Event['actor'] | undefined,
  name: (agentId: string) => string | undefined
): string {
  return !actor
    ? '智囊团'
    : actor.kind === 'operator'
      ? '用户'
      : actor.kind === 'system'
        ? '审批策略'
        : (name(actor.id) ?? actor.id)
}

export function recordTicketApprovalExecution(
  repository: Pick<RoomV2Repository, 'appendEvent'>,
  request: RoomV2Event,
  decision: RoomV2Event,
  state: StudioTicketApprovalExecution['state']
) {
  const action = request.ticketApprovalAction
  if (!action) {
    throw new Error('studio_ticket_approval_action_missing')
  }
  const id = `${request.id}:${state === 'claimed' ? 'ticket-claim' : 'ticket-result'}`
  return repository.appendEvent({
    schemaVersion: 2,
    id,
    idempotencyKey: id,
    roomId: request.roomId,
    type: 'system',
    actor: { kind: 'system', id: 'studio:ticket-approval' },
    correlationId: action.ticketId,
    causationId: decision.id,
    ticketApprovalExecution: {
      schemaVersion: 1,
      requestId: request.id,
      ticketId: action.ticketId,
      sourceHash: action.sourceHash,
      decisionId: decision.id,
      state
    },
    body:
      state === 'returned'
        ? '原招聘/编制处理器已返回，业务结果以原工单为准。'
        : state === 'claimed'
          ? '原招聘/编制处理器取得执行权。'
          : '请核对原招聘/编制执行记录，不要重复执行。',
    createdAt: new Date().toISOString()
  }).replayed
}

export function markTicketApprovalForReview(
  repository: Pick<RoomV2Repository, 'listAttentionItems' | 'putAttentionItem'>,
  store: Pick<StudioTicketStore, 'update'>,
  ticket: StudioTicket,
  request: RoomV2Event | null,
  hasRunning: boolean
): void {
  const item = request
    ? repository.listAttentionItems(request.roomId).find((item) => item.source.id === request.id)
    : null
  if (item && request) {
    repository.putAttentionItem({
      ...item,
      category: 'human_required',
      status: 'open',
      updatedAt: new Date().toISOString()
    })
  } else if (!hasRunning && (ticket.status === 'open' || ticket.status === 'waiting')) {
    store.update(ticket.ticketId, (current) => ({
      ...current,
      status: 'escalated',
      reviewNote: '审批或执行状态需要核对，请检查原记录；不要重复执行。',
      updatedAt: new Date().toISOString()
    }))
  }
}
