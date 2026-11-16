import { startRoomFailedDeliveryRecovery } from './room-v2-failed-delivery-recovery'
import type { AutomationInspectionTicks } from '../automations/automation-inspection-ticks'
import type { RoomV2Repository } from './room-v2-repository'
import type { RoomV2NativeRecovery } from './room-v2-native-recovery'
import type { RoomV2NativeConversations } from './room-v2-native-conversations'
import type { RoomV2NativeDelivery } from './room-v2-native-delivery'
import { RoomV2MemberSettlement } from './room-v2-member-settlement'

/** AutomationService supplies the clock; original Room rows retain retry lineage across restarts. */
export function startRoomUnknownInspection(
  ticks: AutomationInspectionTicks,
  repository: RoomV2Repository,
  conversations: RoomV2NativeConversations,
  recovery: RoomV2NativeRecovery,
  delivery: RoomV2NativeDelivery
): () => Promise<void> {
  const settlement = RoomV2MemberSettlement.attach(repository, conversations, recovery)
  let pending: Promise<void> | undefined
  let closed = false
  const inspect = async () => {
    await settlement.settleAll()
    for (const held of repository.listHistoryRetryDeliveries()) {
      if (closed) {
        break
      }
      const event = repository.getEventById(held.roomId, held.eventId)
      if (event) {
        await delivery.retryQuotaHeld(event, held.attemptId, held.agentId)
      }
    }
  }
  const run = () => {
    if (pending || closed) {
      return
    }
    pending = inspect()
      .catch(() => console.warn('[room-v2] unknown inspection pending'))
      .finally(() => {
        pending = undefined
      })
  }
  const unsubscribe = ticks.subscribeTick(run, () => 15_000)
  run()
  return async () => {
    closed = true
    unsubscribe()
    await pending
  }
}

/** Both recovery paths subscribe to the existing clock and settle before Runtime closes. */
export function startRoomRecoveryInspection(
  ticks: AutomationInspectionTicks,
  repository: RoomV2Repository,
  conversations: RoomV2NativeConversations,
  recovery: RoomV2NativeRecovery,
  delivery: RoomV2NativeDelivery
): () => Promise<void> {
  const stopUnknown = startRoomUnknownInspection(
    ticks,
    repository,
    conversations,
    recovery,
    delivery
  )
  const stopFailures = startRoomFailedDeliveryRecovery(ticks, repository, delivery)
  return async () => {
    await Promise.all([stopUnknown(), stopFailures()])
  }
}
