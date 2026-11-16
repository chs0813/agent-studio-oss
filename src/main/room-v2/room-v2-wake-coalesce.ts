import type { WakeRequest } from '../../shared/agent-studio/collaboration-kernel-types'
import type { RoomV2Event } from '../../shared/room-v2-types'
import type { RoomV2Repository } from './room-v2-repository'

/**
 * R22 §4.4 merged wakes, pilot Rooms only (item sessions on, non-confidential).
 *
 * An automatic post (ticket, feedback, deadline digest) waits this long, held as
 * `room_wake_coalesce`; the held queue's 15-second tick then sends everything waiting for the
 * same member as one batch, so a member is woken once instead of once per post. With the tick
 * the wait stays within the 60 seconds the design allows.
 * Immediate, never merged: the user's own messages, @-requests and replies between members,
 * and approval requests. Rooms outside the pilot behave exactly as before.
 */
export const ROOM_WAKE_COALESCE_MS = 45_000
/** The oldest post of a batch never waits longer than this, however many keep arriving. */
export const ROOM_WAKE_COALESCE_MAX_MS = 60_000

export function shouldCoalesceRoomWake(
  repository: Pick<RoomV2Repository, 'contextPolicy'>,
  event: RoomV2Event,
  request: WakeRequest
): boolean {
  if (
    request.initiator === 'operator' ||
    event.agentExchange ||
    event.id.startsWith('room-approval-request-')
  ) {
    return false
  }
  try {
    repository.contextPolicy.assertItemSessions(event.roomId)
    return true
  } catch {
    return false
  }
}
