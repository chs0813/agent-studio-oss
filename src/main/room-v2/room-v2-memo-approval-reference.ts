import type { RoomV2Event } from '../../shared/room-v2-types'
import type { DecisionMemo } from '../../shared/studio-decision-memo'
import type { RoomV2Repository } from './room-v2-repository'

/** The original queue's stored decision authorizes the domain effect, not a model claim. */
export function approvedMemoDecisionActor(
  repository: Pick<RoomV2Repository, 'getEventById'>,
  candidate: RoomV2Event,
  reply: RoomV2Event,
  summary: RoomV2Event,
  memo: DecisionMemo
) {
  const decision = repository.getEventById(reply.roomId, candidate.id)
  const record = decision?.approvalRecord
  const request = record ? repository.getEventById(reply.roomId, record.requestId) : null
  const start = summary.sourceRef
    ? repository.getEventById(reply.roomId, summary.sourceRef.id)
    : null
  if (
    !decision ||
    JSON.stringify(decision) !== JSON.stringify(candidate) ||
    record?.decision !== 'approve' ||
    record.kind !== 'decision_memo' ||
    decision.causationId !== request?.id ||
    request?.decisionMemoAction?.replyId !== reply.id ||
    request.decisionMemoAction.summaryRequestId !== summary.id ||
    ((memo.approval.needsOperator || start?.sourceRef?.kind === 'proposal') &&
      (decision.actor.kind !== 'operator' || record.decidedBy !== 'operator'))
  ) {
    throw new Error('room_decision_memo_approval_reference_invalid')
  }
  return decision.actor
}
