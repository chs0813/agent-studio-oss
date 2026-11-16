import type { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import type { RoomV2Repository } from './room-v2-repository'
import { stable, undeliveredAttentionId } from './room-v2-native-delivery-records'

const PRE_DISPATCH_HOLDS = new Set([
  'room_mention_delivery_held',
  'room_agent_reply_delivery_held',
  'room_agent_request_delivery_held',
  'room_agent_reply_authorization_denied'
])

/** Repair presentation records only; execution and original delivery facts remain untouched. */
export function repairRoomDeliveryAttention(
  repository: RoomV2Repository,
  kernel: CollaborationKernelRepository,
  roomId: string
): void {
  const attention = repository.listAttentionItems(roomId)
  for (const delivery of repository.listLatestMemberDeliveries(roomId)) {
    if (
      !['held', 'unknown'].includes(delivery.status) ||
      !delivery.wakeId ||
      delivery.id !== stable('room-delivery', delivery.wakeId) ||
      attention.some(
        (item) =>
          item.status === 'open' &&
          ((item.source.kind === 'delivery' && item.source.id === delivery.id) ||
            (item.source.kind === 'wake' && item.source.id === delivery.wakeId) ||
            item.id === undeliveredAttentionId(delivery.wakeId!))
      )
    ) {
      continue
    }
    const receipt = kernel.getWakeReceipt(delivery.wakeId)
    const quota =
      ['not_started', 'started'].includes(delivery.executionState ?? '') &&
      delivery.reason === 'quota_exhausted'
    // The coordinator persists a wake before any provider effect; these exact legacy holds
    // without a wake and without native execution references were refused before dispatch.
    const undelivered =
      delivery.status === 'held' &&
      !receipt &&
      !delivery.nativeTurnId &&
      !delivery.nativeSessionRef &&
      PRE_DISPATCH_HOLDS.has(delivery.reason ?? '')
    if (!quota && !undelivered && receipt?.state !== 'unknown') {
      continue
    }
    const id = quota
      ? stable('room-quota', delivery.wakeId)
      : undelivered
        ? undeliveredAttentionId(delivery.wakeId)
        : stable('room-recovery', delivery.wakeId)
    if (attention.some((item) => item.id === id)) {
      continue
    }
    repository.putAttentionItem({
      schemaVersion: 2,
      id,
      roomId,
      source: undelivered
        ? { kind: 'event', id: delivery.eventId }
        : { kind: 'delivery', id: delivery.id },
      category: quota ? 'held' : undelivered ? 'delivery_failed' : 'human_required',
      status: 'open',
      createdAt: delivery.updatedAt,
      updatedAt: delivery.updatedAt
    })
  }
}
