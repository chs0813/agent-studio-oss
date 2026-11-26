import type { RoomV2Repository } from './room-v2-repository'
import { stable } from './room-v2-native-delivery-records'

/**
 * Retires the Room quota hold (removed 2026-11-17): a quota-ended delivery is now a plain failure
 * and the provider's own limit error is the notice. Deliveries older builds parked as "waiting
 * for quota" become failed and their waiting cards close. Exit: drop once no install predates it.
 */
export function retireRoomQuotaHolds(repository: RoomV2Repository, now: string): void {
  for (const delivery of repository.listQuotaHeldDeliveries()) {
    repository.putDelivery({ ...delivery, status: 'failed', updatedAt: now })
    if (!delivery.wakeId) {
      continue
    }
    const id = stable('room-quota', delivery.wakeId)
    const attention = repository
      .listAttentionItems(delivery.roomId)
      .find((item) => item.id === id && item.status === 'open')
    if (attention) {
      repository.putAttentionItem({ ...attention, status: 'resolved', updatedAt: now })
    }
  }
}
