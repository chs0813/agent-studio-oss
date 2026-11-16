import type { RoomV2MessageReceipt } from '../../shared/room-v2-api-types'
import type { RoomV2Delivery } from '../../shared/room-v2-types'
import type { RoomV2Repository } from './room-v2-repository'
import { isRoomPassReply } from '../../shared/room-v2-mention-text'
import { nativeReplyId } from './room-v2-native-delivery-records'
import { currentRoomEventDeliveries } from './room-v2-current-deliveries'

const RECEIPT_STATE: Record<RoomV2Delivery['status'], RoomV2MessageReceipt['state']> = {
  pending: 'sending',
  accepted: 'received',
  wake_requested: 'sending',
  working: 'received',
  completed: 'replied',
  held: 'unconfirmed',
  unknown: 'unconfirmed',
  failed: 'undelivered',
  cancelled: 'undelivered'
}

/**
 * Which recipients each message reached, from its per-recipient delivery records.
 * Why deliveries and not the conversation cursor: a Room turn carries only the addressed
 * message, so a cursor past an unaddressed message does not mean the Agent saw it.
 */
export function listRoomMessageReceipts(
  repository: Pick<RoomV2Repository, 'getEventById' | 'listDeliveries'>,
  roomId: string,
  eventIds: readonly string[]
): Record<string, RoomV2MessageReceipt[]> {
  const receipts: Record<string, RoomV2MessageReceipt[]> = {}
  for (const eventId of eventIds) {
    const event = repository.getEventById(roomId, eventId)
    if (!event) {
      continue
    }
    receipts[eventId] = currentRoomEventDeliveries(repository.listDeliveries(eventId)).map(
      (delivery) => {
        const state = RECEIPT_STATE[delivery.status]
        if (state !== 'replied' || !delivery.wakeId || !delivery.nativeTurnId) {
          return { agentId: delivery.agentId, state }
        }
        const reply = repository.getEventById(
          roomId,
          nativeReplyId(event, delivery.wakeId, delivery.nativeTurnId)
        )
        return {
          agentId: delivery.agentId,
          state: isRoomPassReply(reply?.body) ? 'passed' : state,
          proof: { turnId: delivery.nativeTurnId, at: delivery.updatedAt }
        }
      }
    )
  }
  return receipts
}
