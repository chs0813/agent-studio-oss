import { createHash } from 'node:crypto'
import { z } from 'zod'
import { ROOM_LOCAL_OPERATOR_ID } from '../../shared/room-v2-types'
import type { RoomV2Repository } from '../room-v2/room-v2-repository'
import { approvalRequestForAttention } from './studio-approval-attention'

export const StudioApprovalReviewCloseSchema = z
  .object({
    roomId: z.string().trim().min(1).max(240),
    attentionId: z.string().trim().min(1).max(240)
  })
  .strict()

const hash = (value: string) => createHash('sha256').update(value).digest('hex').slice(0, 32)

/**
 * Why: an approved permission-class call whose result could not be confirmed is moved to the
 * operator's review, and nothing let the operator finish that review: the inbox offered the
 * Room delivery recovery, which refuses an approval card. The operator, having checked the
 * original records, closes it here. Nothing is replayed; the closing is recorded in the Room.
 */
export function closeStudioApprovalReview(
  repository: Pick<
    RoomV2Repository,
    'listAttentionItems' | 'getEventById' | 'appendEvent' | 'putAttentionItem'
  >,
  input: unknown,
  now: () => Date = () => new Date()
): { roomId: string; attentionId: string } {
  const { roomId, attentionId } = StudioApprovalReviewCloseSchema.parse(input)
  const item = repository.listAttentionItems(roomId).find((row) => row.id === attentionId)
  if (!item || item.status !== 'open' || item.category !== 'human_required') {
    throw new Error('studio_approval_review_not_open')
  }
  const request = approvalRequestForAttention(repository, item)
  if (
    !request ||
    !(
      request.permissionAction ||
      request.ticketApprovalAction ||
      request.roomMentionAction ||
      request.decisionMemoAction
    )
  ) {
    throw new Error('studio_approval_review_not_closable')
  }
  const at = now().toISOString()
  const id = `approval-review-closed-${hash(`${roomId}:${attentionId}`)}`
  repository.appendEvent({
    schemaVersion: 2,
    id,
    idempotencyKey: id,
    roomId,
    type: 'system',
    actor: { kind: 'operator', id: ROOM_LOCAL_OPERATOR_ID },
    correlationId: request.correlationId,
    causationId: request.id,
    body: '用户已核对原执行记录并结束这张审批卡；原动作没有重放。',
    createdAt: at
  })
  repository.putAttentionItem({ ...item, status: 'resolved', updatedAt: at })
  return { roomId, attentionId }
}
