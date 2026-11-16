import type { RoomV2AttentionItem } from '../../shared/room-v2-types'
import type { RoomV2Repository } from '../room-v2/room-v2-repository'

/** Shown with the refusal so an Agent stops retrying a card only the operator can settle. */
export const ORIGINAL_EXECUTION_REVIEW_HINT =
  'studio_permission_original_execution_review_required: 该申请已批准，但原执行结果无法确认，' +
  '已转为「核对原执行」，只能由用户在「待我处理」里核验或放弃；你无需再决定，也不要重复执行。'

export type StudioApprovalStatusNote = {
  roomId: string
  attentionId: string
  status: 'review_by_operator' | 'closed'
  note: string
}

/**
 * Why: a forwarded approval names one attentionId. Once that card leaves the decidable list
 * (settled, or moved to the operator's execution review) a bare `[]` reads as "not found" and
 * the deciding Agent keeps asking; this says what happened to it instead.
 */
export function studioApprovalStatusNote(
  item: Pick<RoomV2AttentionItem, 'id' | 'roomId' | 'status' | 'category'> | undefined
): StudioApprovalStatusNote | null {
  if (!item) {
    return null
  }
  if (item.status === 'open' && item.category === 'human_required') {
    return {
      roomId: item.roomId,
      attentionId: item.id,
      status: 'review_by_operator',
      note: ORIGINAL_EXECUTION_REVIEW_HINT.split(': ')[1] ?? ORIGINAL_EXECUTION_REVIEW_HINT
    }
  }
  if (item.status === 'resolved') {
    return {
      roomId: item.roomId,
      attentionId: item.id,
      status: 'closed',
      note: '这张审批已经结束，无需再处理。'
    }
  }
  return null
}

/** Looks up the attentionId a forwarded card named; null without one or when it is unknown. */
export function findStudioApprovalStatusNote(
  repository: Pick<RoomV2Repository, 'listRooms' | 'listAttentionItems'>,
  filter: { roomId?: string; attentionId?: string }
): StudioApprovalStatusNote | null {
  if (!filter.attentionId) {
    return null
  }
  const item = repository
    .listRooms()
    .filter((room) => !filter.roomId || room.id === filter.roomId)
    .flatMap((room) => repository.listAttentionItems(room.id))
    .find((row) => row.id === filter.attentionId)
  return studioApprovalStatusNote(item)
}
