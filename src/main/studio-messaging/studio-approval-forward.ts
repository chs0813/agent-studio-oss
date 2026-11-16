import { createHash } from 'node:crypto'
import type { StudioApprovalPolicyOwner } from './studio-approval-policy-owner'
import { studioApprovalDecisionId } from './studio-approval-attention'
import type { RoomV2Event } from '../../shared/room-v2-types'
import type { StudioApprovalEntry } from '../../shared/studio-approval'
import type { StudioApprovalRecord } from '../../shared/studio-approval-policy'

export function studioApprovalForwardText(
  request: RoomV2Event,
  entry: Pick<StudioApprovalEntry, 'roomId' | 'attentionId'>,
  record: StudioApprovalRecord
): string {
  return [
    '【待你审批】以下是原审批记录的定位与摘要，不包含执行授权。',
    JSON.stringify({
      kind: record.kind,
      requesterId: record.requesterId,
      policyRevision: record.route.policyRevision
    }),
    (request.body ?? '').split('\n')[0]?.slice(0, 200),
    ...(request.decisionMemoAction
      ? [
          `先读取原报告：studio_read_discussion_report ${JSON.stringify({ roomId: request.roomId, eventId: request.decisionMemoAction.replyId })}`
        ]
      : []),
    ...(request.ticketApprovalAction ||
    request.permissionAction ||
    request.executionReviewAction ||
    request.recoveryReference ||
    request.attentionReview
      ? [
          `先读取原申请参数：studio_list_approvals ${JSON.stringify({ roomId: entry.roomId, attentionId: entry.attentionId })}`
        ]
      : []),
    `使用 studio_decide_approval 决定，roomId=${entry.roomId}，attentionId=${entry.attentionId}；decision=approve、decline 或 escalate（上交）。`,
    '仅批准你有权决定的原申请；无法判断时拒绝或交用户处理。不要重复执行申请中的动作。'
  ].join('\n')
}

export const studioApprovalForwardKey = (request: RoomV2Event, record: StudioApprovalRecord) =>
  `studio-approval-forward-${createHash('sha256').update(`${request.id}:${record.route.escalations.length}:${record.route.approverId}`).digest('hex').slice(0, 32)}`

export function forwardStudioApproval(
  deps: Pick<
    ConstructorParameters<typeof StudioApprovalPolicyOwner>[0],
    'repository' | 'forwardToPrivate'
  >,
  owner: Pick<StudioApprovalPolicyOwner, 'latest' | 'escalate'>,
  request: RoomV2Event,
  entry: Pick<StudioApprovalEntry, 'roomId' | 'attentionId'>,
  record: StudioApprovalRecord
): void {
  const reviewer = record.route.approverId
  if (record.route.mode !== 'superior' || !reviewer) {
    return
  }
  const key = studioApprovalForwardKey(request, record)
  const isCurrent = () => {
    const current = owner.latest(request)
    return (
      deps.repository.getAttentionItem(entry.roomId, entry.attentionId)?.status === 'open' &&
      !deps.repository.getEventById(entry.roomId, studioApprovalDecisionId(entry.attentionId)) &&
      current?.route.mode === 'superior' &&
      current.route.approverId === reviewer &&
      current.route.escalations.length === record.route.escalations.length
    )
  }
  const text = studioApprovalForwardText(request, entry, record)
  void deps
    .forwardToPrivate(reviewer, text, key, record.requesterId, isCurrent)
    .then((item) => {
      if (item && ['failed', 'cancelled', 'interrupted'].includes(item.status)) {
        throw new Error('studio_approval_superior_delivery_unavailable')
      }
    })
    .catch(() => {
      if (isCurrent()) {
        owner.escalate(request, entry, 'operator')
      }
    })
}
