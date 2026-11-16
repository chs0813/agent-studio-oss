import { parseDecisionMemo } from '../../shared/studio-decision-memo'
import type { StudioDecisionMemoAction } from '../../shared/studio-decision-memo-action'
import type { RoomV2Event } from '../../shared/room-v2-types'
import type { RoomV2Repository } from '../room-v2/room-v2-repository'
import { thinkTankMayApprove } from '../room-v2/room-v2-decision-memo'

/** Derive approval facts from the original stored report, not notification or model metadata. */
export function decisionMemoApprovalSource(
  repository: Pick<RoomV2Repository, 'getEventById'>,
  reply: RoomV2Event
) {
  const stored = repository.getEventById(reply.roomId, reply.id)
  const summary = reply.causationId
    ? repository.getEventById(reply.roomId, reply.causationId)
    : null
  const memo = parseDecisionMemo(reply.body)
  if (
    reply.actor.kind !== 'agent' ||
    JSON.stringify(stored) !== JSON.stringify(reply) ||
    !memo ||
    summary?.sourceRef?.kind !== 'discussion_summary' ||
    !summary.targetAgentIds?.includes(reply.actor.id)
  ) {
    throw new Error('studio_decision_memo_source_invalid')
  }
  const start = repository.getEventById(reply.roomId, summary.sourceRef.id)
  const action: StudioDecisionMemoAction = {
    schemaVersion: 1,
    replyId: reply.id,
    summaryRequestId: summary.id
  }
  return {
    agentId: reply.actor.id,
    roomId: reply.roomId,
    key: `decision-memo:${reply.id}`,
    input: {
      category: 'irreversible',
      title: '讨论决策备忘录',
      detail: `${memo.conclusion.slice(0, 240)}\n原报告：${JSON.stringify({ roomId: reply.roomId, eventId: reply.id })}。批准只将工作项交原工单入口，发布、花钱等实际步骤仍须各自审批。`
    },
    memo: {
      action,
      operatorOnly: memo.approval.needsOperator || start?.sourceRef?.kind === 'proposal',
      legacyAuto: thinkTankMayApprove(repository, reply.roomId, summary, memo),
      reviewerAgentId: summary.discussionDecision?.reviewerAgentId
    }
  }
}
