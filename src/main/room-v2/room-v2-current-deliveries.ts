import type { RoomV2Delivery } from '../../shared/room-v2-types'

/** A retry supersedes its predecessor regardless of later diagnostic timestamps. */
export function currentRoomEventDeliveries(
  deliveries: readonly RoomV2Delivery[]
): RoomV2Delivery[] {
  const key = (item: RoomV2Delivery, attemptId: string) =>
    JSON.stringify([item.eventId, item.agentId, attemptId])
  const superseded = new Set(
    deliveries.flatMap((item) =>
      item.previousAttemptId ? [key(item, item.previousAttemptId)] : []
    )
  )
  const latest = new Map<string, RoomV2Delivery>()
  for (const delivery of deliveries) {
    if (superseded.has(key(delivery, delivery.attemptId))) {
      continue
    }
    const previous = latest.get(delivery.agentId)
    if (!previous || previous.updatedAt <= delivery.updatedAt) {
      latest.set(delivery.agentId, delivery)
    }
  }
  return [...latest.values()]
}
