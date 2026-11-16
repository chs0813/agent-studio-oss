import type { RoomV2Event } from '../../shared/room-v2-types'
import type { WakeRequest } from '../../shared/agent-studio/collaboration-kernel-types'
import type { NativeChatQuotaHold } from '../native-chat/native-chat-quota-store'
import type { RoomV2Repository } from './room-v2-repository'
import { deliveryRecord, stable } from './room-v2-native-delivery-records'

export function holdRoomQuota(
  repository: RoomV2Repository,
  event: RoomV2Event,
  request: WakeRequest,
  hold: NativeChatQuotaHold,
  now: string,
  interrupted?: { sessionId: string; turnId: string }
): void {
  const delivery = repository.putDelivery({
    ...deliveryRecord(event, request, 'held', now, 'quota_exhausted'),
    executionState: interrupted ? 'started' : 'not_started',
    ...(interrupted
      ? { nativeSessionRef: interrupted.sessionId, nativeTurnId: interrupted.turnId }
      : {}),
    quotaIdentity: hold.identity,
    ...(hold.resetAt ? { quotaResetAt: hold.resetAt } : {})
  })
  const id = stable('room-quota', request.wakeId)
  if (!repository.listAttentionItems(event.roomId).some((item) => item.id === id)) {
    repository.putAttentionItem({
      schemaVersion: 2,
      id,
      roomId: event.roomId,
      source: { kind: 'delivery', id: delivery.id },
      category: 'held',
      status: 'open',
      createdAt: now,
      updatedAt: now
    })
  }
}

export function resolveSupersededQuotaAttention(
  repository: RoomV2Repository,
  roomId: string,
  previousAttemptId: string,
  now: string
): void {
  const id = stable('room-quota', previousAttemptId)
  const attention = repository.listAttentionItems(roomId).find((item) => item.id === id)
  if (attention?.status === 'open') {
    repository.putAttentionItem({ ...attention, status: 'resolved', updatedAt: now })
  }
}
