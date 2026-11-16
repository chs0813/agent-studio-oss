import type { RoomV2UndeliveredMessage } from '../../shared/room-v2-api-types'
import type { RoomV2Delivery } from '../../shared/room-v2-types'
import type { RoomV2Repository } from './room-v2-repository'
import { undeliveredAttentionId } from './room-v2-native-delivery-records'

type Repository = Pick<
  RoomV2Repository,
  'listAttentionItems' | 'listDeliveries' | 'getEventById' | 'putAttentionItem' | 'putDelivery'
>

function undeliveredDelivery(
  repository: Repository,
  item: { id: string; source: { id: string } }
): RoomV2Delivery | undefined {
  return repository
    .listDeliveries(item.source.id)
    .find((delivery) => delivery.wakeId && undeliveredAttentionId(delivery.wakeId) === item.id)
}

/** Messages the Room could not hand to an Agent, oldest first, for resend or cancel. */
export function listUndeliveredRoomMessages(
  repository: Repository,
  roomId: string
): RoomV2UndeliveredMessage[] {
  return repository.listAttentionItems(roomId).flatMap((item) => {
    if (item.category !== 'delivery_failed' || item.status !== 'open') {
      return []
    }
    const delivery = undeliveredDelivery(repository, item)
    const event = delivery ? repository.getEventById(roomId, delivery.eventId) : null
    if (!delivery || !event?.body) {
      return []
    }
    return [
      {
        attentionId: item.id,
        eventId: event.id,
        sequence: event.sequence,
        agentId: delivery.agentId,
        body: event.body,
        reason: delivery.reason ?? 'room_native_delivery_failed',
        failedAt: delivery.updatedAt
      }
    ]
  })
}

/**
 * Closes an undelivered message once the operator resent it as a new message or gave
 * it up. The original is never re-delivered: a resend is a new event with a new deadline.
 */
export function resolveUndeliveredRoomMessage(
  repository: Repository,
  roomId: string,
  attentionId: string,
  outcome: 'resent' | 'cancelled',
  now: string
): void {
  const item = repository
    .listAttentionItems(roomId)
    .find((entry) => entry.id === attentionId && entry.category === 'delivery_failed')
  if (!item) {
    throw new Error('room_undelivered_message_not_found')
  }
  if (item.status === 'resolved') {
    return
  }
  const delivery = undeliveredDelivery(repository, item)
  if (delivery && outcome === 'cancelled') {
    repository.putDelivery({
      ...delivery,
      status: 'cancelled',
      reason: 'room_operator_cancelled',
      updatedAt: now
    })
  }
  repository.putAttentionItem({ ...item, status: 'resolved', updatedAt: now })
}
