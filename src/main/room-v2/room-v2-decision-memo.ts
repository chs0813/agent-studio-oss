import { approvedMemoDecisionActor } from './room-v2-memo-approval-reference'
import { discussionSummarySuperseded } from './room-v2-discussion-plan'
import {
  DECISION_MEMO_APPROVED_PREFIX,
  parseDecisionMemo,
  type DecisionMemo
} from '../../shared/studio-decision-memo'
import { ROOM_LOCAL_OPERATOR_ID, type RoomV2Event } from '../../shared/room-v2-types'
import { stable } from './room-v2-native-delivery-records'
import type { RoomV2Repository } from './room-v2-repository'

/**
 * The operator's approval of a moderator's decision memo. Only the moderator's reply to the
 * memo request Studio opened counts, and only when it carries a valid memo; approving twice is
 * a no-op. The approval is what lets the memo's work items become department tickets.
 */
export function approveDecisionMemo(
  repository: RoomV2Repository,
  input: { roomId: string; eventId: string },
  now: Date,
  /** The think tank approves only what its moderator marked as not needing the operator. */
  by: 'operator' | 'think_tank' | { agentId: string } | { approvalEvent: RoomV2Event } = 'operator'
): { memo: DecisionMemo; moderatorAgentId: string; proposalTicketId: string | null } {
  const { reply, request, memo } = readDecisionMemo(repository, input)
  if (
    typeof by === 'object' &&
    'agentId' in by &&
    (request.discussionDecision?.reviewerAgentId !== by.agentId || memo.approval.needsOperator)
  ) {
    throw new Error('room_decision_memo_needs_operator')
  }
  if (by === 'think_tank' && !thinkTankMayApprove(repository, input.roomId, request, memo)) {
    throw new Error('room_decision_memo_needs_operator')
  }
  const start = request.sourceRef
    ? repository.getEventById(input.roomId, request.sourceRef.id)
    : null
  const actor =
    typeof by === 'object' && 'approvalEvent' in by
      ? approvedMemoDecisionActor(repository, by.approvalEvent, reply, request, memo)
      : by === 'operator'
        ? { kind: 'operator', id: ROOM_LOCAL_OPERATOR_ID }
        : {
            kind: 'agent',
            id: typeof by === 'object' && 'agentId' in by ? by.agentId : reply.actor.id
          }
  const approved = {
    memo,
    moderatorAgentId: reply.actor.id,
    proposalTicketId: start?.sourceRef?.kind === 'proposal' ? start.sourceRef.id : null
  }
  const id = stable('room-memo-approved', reply.id)
  if (repository.getEventById(input.roomId, id)) {
    return approved
  }
  repository.appendEvent({
    schemaVersion: 2,
    id,
    idempotencyKey: id,
    roomId: input.roomId,
    type: 'system',
    actor,
    correlationId: reply.correlationId,
    causationId: reply.id,
    body: `${DECISION_MEMO_APPROVED_PREFIX}${reply.id}`,
    ...(request.discussionDecision ? { discussionDecision: request.discussionDecision } : {}),
    createdAt: now.toISOString()
  })
  return approved
}

/** A memo the moderator kept from the operator, unless its discussion began as a proposal. */
export function thinkTankMayApprove(
  repository: Pick<RoomV2Repository, 'getEventById'>,
  roomId: string,
  request: RoomV2Event,
  memo: DecisionMemo
): boolean {
  const start = request.sourceRef ? repository.getEventById(roomId, request.sourceRef.id) : null
  return (
    !request.discussionDecision &&
    !memo.approval.needsOperator &&
    start?.sourceRef?.kind !== 'proposal'
  )
}

/** Read only the original, current moderator reply to the host's summary request. */
export function readDecisionMemo(
  repository: RoomV2Repository,
  input: { roomId: string; eventId: string }
) {
  const reply = repository.getEventById(input.roomId, input.eventId)
  const request = reply?.causationId
    ? repository.getEventById(input.roomId, reply.causationId)
    : null
  if (
    !reply ||
    reply.type !== 'message' ||
    reply.actor.kind !== 'agent' ||
    request?.sourceRef?.kind !== 'discussion_summary' ||
    !request.targetAgentIds?.includes(reply.actor.id)
  ) {
    throw new Error('room_decision_memo_not_found')
  }
  if (discussionSummarySuperseded(repository, request)) {
    throw new Error('room_decision_memo_superseded')
  }
  const memo = parseDecisionMemo(reply.body)
  if (!memo) {
    throw new Error('room_decision_memo_not_found')
  }
  return { reply, request, memo }
}
