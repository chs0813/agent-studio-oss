import type { RoomV2Event } from '../../shared/room-v2-types'
import type { WakeReceipt, WakeRequest } from '../../shared/agent-studio/collaboration-kernel-types'
import type { RoomBusyDeliveryQueue } from './room-v2-busy-delivery-queue'
import type { roomNativeRecordWriters } from './room-v2-native-delivery-records'
import type { RoomV2Repository } from './room-v2-repository'
import { resolveSupersededQuotaAttention } from './room-v2-quota-hold'
import { STUDIO_AGENT_WAKE_BUDGET_EXCEEDED } from '../collaboration-kernel/studio-agent-wake-budget'

type Settlement = {
  repository: RoomV2Repository
  records: ReturnType<typeof roomNativeRecordWriters>
  busy: RoomBusyDeliveryQueue
  now: () => Date
  event: RoomV2Event
  request: WakeRequest
  receipt: WakeReceipt
  previousAttemptId?: string
}

/**
 * Records what a receipt means for the Room projection. A busy member holds the message for a
 * later attempt; other refusals before any provider effect are undelivered messages.
 */
export function settleRoomDeliveryReceipt(input: Settlement): void {
  const { repository, records, busy, now, event, request, receipt, previousAttemptId } = input
  // The send call can finish before or after the final event; never regress the Room projection.
  const recorded = repository
    .listDeliveries(event.id)
    .find((entry) => entry.wakeId === request.wakeId)
  const unrecorded = !recorded || recorded.status === 'pending'
  if (
    unrecorded &&
    receipt.attempt === 0 &&
    receipt.state === 'rejected' &&
    receipt.reason === 'collaboration_wake_single_writer_busy'
  ) {
    busy.hold(event, request, 'room_target_busy')
  } else if (
    unrecorded &&
    receipt.state === 'rejected' &&
    receipt.reason === STUDIO_AGENT_WAKE_BUDGET_EXCEEDED
  ) {
    // Throttled, not dropped: the held queue sends it when the shared budget has room again.
    busy.hold(event, request, 'room_wake_budget_held')
  } else if (
    unrecorded &&
    receipt.attempt === 0 &&
    (receipt.state === 'rejected' || receipt.state === 'expired')
  ) {
    records.undelivered(event, request, receipt.reason ?? 'room_native_wake_not_executed')
  } else if (unrecorded && recorded?.batchMemberIds && receipt.state === 'failed') {
    records.undelivered(event, request, receipt.reason ?? 'room_native_wake_not_executed')
  } else if (!recorded) {
    records.writeDelivery(event, request, 'unknown', 'room_native_wake_not_executed')
  }
  if (previousAttemptId) {
    resolveSupersededQuotaAttention(
      repository,
      event.roomId,
      previousAttemptId,
      now().toISOString()
    )
  }
}
