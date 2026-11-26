import { NATIVE_HISTORY_RETRY_NOTICE } from '../../shared/native-chat-message-queue'
import { isDeepStrictEqual } from 'node:util'
import type { WakeRequest } from '../../shared/agent-studio/collaboration-kernel-types'
import type { RoomV2Delivery, RoomV2Event } from '../../shared/room-v2-types'
import { wakeRequest } from './room-v2-native-delivery-records'
import { isTemporaryRoomDeliveryFailure } from './room-v2-delivery-failure-policy'

/** Holds that provably never reached a provider; a new attempt of the same message is safe. */
export const RETRYABLE_UNSTARTED_HOLDS: ReadonlySet<string> = new Set([
  // The member was busy with another turn, or still being set up; the message waited for it.
  'room_target_busy',
  'room_member_not_ready',
  'room_native_wake_not_executed',
  'room_agent_reply_delivery_held',
  'room_agent_request_delivery_held',
  'room_mention_delivery_held',
  'room_history_absent',
  // Refused by the shared wake budget before any provider call.
  'room_wake_budget_held',
  // Held for a pilot Room's merge window before any provider call.
  'room_wake_coalesce'
])

/** Retry lineage stays on the same message; only an attempt that never started is resent. */
export function heldRetryRequest(
  event: RoomV2Event,
  deliveries: readonly RoomV2Delivery[],
  previousAttemptId: string,
  now: string
): WakeRequest {
  const previous = deliveries.find(
    (item) =>
      item.attemptId === previousAttemptId &&
      item.agentId === event.subjectAgentId &&
      item.eventId === event.id
  )
  const successor = deliveries.find(
    (item) =>
      item.previousAttemptId === previousAttemptId &&
      item.agentId === event.subjectAgentId &&
      item.eventId === event.id
  )
  const batchClaimed = !!previous?.batchDeliveryId && previous.batchDeliveryId === successor?.id
  const unstarted =
    previous?.executionState === 'not_started' ||
    (previous?.executionState === undefined &&
      !previous?.nativeTurnId &&
      !previous?.nativeSessionRef)
  if (
    !previous ||
    (previous.batchDeliveryId && !batchClaimed) ||
    (!batchClaimed &&
      (previous.status !== 'held' ||
        !(
          RETRYABLE_UNSTARTED_HOLDS.has(previous.reason ?? '') ||
          (isTemporaryRoomDeliveryFailure(previous.reason) &&
            previous.executionState === 'not_started')
        ) ||
        !unstarted))
  ) {
    throw new Error('room_held_retry_execution_unconfirmed')
  }
  return wakeRequest(event, { previousAttemptId, createdAt: successor?.attemptCreatedAt ?? now })
}

/** Recovery validates against the recorded attempt, never against a newly manufactured wake. */
export function matchesRoomDeliveryAttempt(
  event: RoomV2Event,
  request: WakeRequest,
  deliveries: readonly RoomV2Delivery[]
): boolean {
  const delivery = deliveries.find(
    (item) =>
      item.wakeId === request.wakeId &&
      item.agentId === event.subjectAgentId &&
      item.eventId === event.id
  )
  if (!delivery?.previousAttemptId) {
    return sameStoredRequest(wakeRequest(event), request)
  }
  if (!delivery.attemptCreatedAt) {
    return false
  }
  try {
    return sameStoredRequest(
      heldRetryRequest(event, deliveries, delivery.previousAttemptId, delivery.attemptCreatedAt),
      request
    )
  } catch {
    return false
  }
}

/** Requests stored before `initiator` existed (2026-11-08) match without it; all else is exact. */
function sameStoredRequest(expected: WakeRequest, stored: WakeRequest): boolean {
  if (stored.initiator === undefined) {
    const { initiator: _initiator, ...rest } = expected
    return isDeepStrictEqual(rest, stored)
  }
  return isDeepStrictEqual(expected, stored)
}

export function roomHistoryRetryNotice(
  deliveries: readonly RoomV2Delivery[],
  previousAttemptId?: string
): string {
  return previousAttemptId && deliveries.some((item) => item.reason === 'room_history_absent')
    ? NATIVE_HISTORY_RETRY_NOTICE
    : ''
}
