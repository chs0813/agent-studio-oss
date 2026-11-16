import type { RoomV2Delivery, RoomV2AttentionItem } from '../../shared/room-v2-types'
import type { RoomV2Repository } from './room-v2-repository'
import { undeliveredAttentionId } from './room-v2-native-delivery-records'

const RETRY_DELAYS_MS = [60_000, 5 * 60_000, 15 * 60_000] as const
export const deliveryFailureRetryDelay = (attempts: number) => RETRY_DELAYS_MS[attempts]
export const isTemporaryNativeDeliveryFailure = (reason?: string) =>
  reason === 'native_session_busy'
const TEMPORARY = new Set([
  'open_failed',
  'room_native_open_failed',
  'room_native_owner_unavailable',
  'room_native_provider_not_ready',
  'room_native_wake_not_executed',
  'room_native_send_not_started',
  'room_native_call_deadline_expired'
])
export const isTemporaryRoomDeliveryFailure = (reason?: string) => TEMPORARY.has(reason ?? '')
export type RoomDeliveryFailurePlan =
  | { kind: 'ignore' | 'permanent' }
  | { kind: 'retry'; attempt: number; dueAt: string }

/** A failed result is not permission to replay a turn that may have started. */
export function roomDeliveryFailurePlan(
  delivery: RoomV2Delivery,
  history: readonly RoomV2Delivery[]
): RoomDeliveryFailurePlan {
  if (
    [
      'room_operator_abandoned',
      'room_recovery_abandoned_unverifiable',
      'room_recovery_superseded',
      'cancelled',
      'quota_exhausted'
    ].includes(delivery.reason ?? '')
  ) {
    return { kind: 'ignore' }
  }
  if (
    !isTemporaryRoomDeliveryFailure(delivery.reason) ||
    delivery.executionState !== 'not_started'
  ) {
    return { kind: 'permanent' }
  }
  let retries = 0
  let previous = delivery.previousAttemptId
  const seen = new Set([delivery.attemptId])
  while (previous) {
    if (seen.has(previous)) {
      return { kind: 'permanent' }
    }
    seen.add(previous)
    const parent = history.find(
      (row) =>
        row.attemptId === previous &&
        row.agentId === delivery.agentId &&
        row.eventId === delivery.eventId
    )
    if (!parent) {
      return { kind: 'permanent' }
    }
    if (isTemporaryRoomDeliveryFailure(parent.reason) && parent.executionState === 'not_started') {
      retries++
    }
    previous = parent.previousAttemptId
  }
  const delay = deliveryFailureRetryDelay(retries)
  return delay === undefined
    ? { kind: 'permanent' }
    : {
        kind: 'retry',
        attempt: retries + 1,
        dueAt: new Date(Date.parse(delivery.updatedAt) + delay).toISOString()
      }
}

/** Event-sourced attention still identifies exactly one recipient and original wake. */
export function failedAttentionDelivery(
  repository: Pick<RoomV2Repository, 'getDeliveryById' | 'listDeliveries'>,
  attention: RoomV2AttentionItem
): RoomV2Delivery | null {
  if (attention.source.kind === 'delivery') {
    return repository.getDeliveryById(attention.source.id)
  }
  if (attention.source.kind !== 'event') {
    return null
  }
  return (
    repository
      .listDeliveries(attention.source.id)
      .find(
        (row) =>
          row.roomId === attention.roomId &&
          undeliveredAttentionId(row.wakeId ?? row.attemptId) === attention.id
      ) ?? null
  )
}
