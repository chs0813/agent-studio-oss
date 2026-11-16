import type { RoomV2NativeConversations } from './room-v2-native-conversations'

/**
 * Why a message to this member could not be handed over right now; null when it can.
 * Runs the same preflight a real delivery runs, so a resend is refused with a reason
 * instead of failing again and leaving a second undelivered copy.
 */
export function checkRoomMemberDeliverable(
  conversations: Pick<RoomV2NativeConversations, 'preflight'> | null,
  delivery: { hasActiveDelivery(roomId: string, agentId: string): boolean } | null,
  roomId: string,
  agentId: string
): string | null {
  if (!conversations || !delivery) {
    return 'room_native_delivery_unavailable'
  }
  try {
    conversations.preflight(roomId, agentId)
  } catch (error) {
    return error instanceof Error && error.message.startsWith('room_')
      ? error.message
      : 'room_native_delivery_failed'
  }
  return delivery.hasActiveDelivery(roomId, agentId) ? 'room_native_member_busy' : null
}
