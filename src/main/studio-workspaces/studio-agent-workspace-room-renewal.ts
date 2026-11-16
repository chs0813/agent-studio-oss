import type { RoomV2Runtime } from '../room-v2/room-v2-runtime'

type Rooms = Pick<RoomV2Runtime, 'repository' | 'renewMemberConversation'>

/**
 * A Room conversation is created in the member's workspace of that moment and its claim records
 * that directory; once the default workspace moves, every later delivery to the old claim fails
 * with a context conflict. Renewing opens the member's next Room conversation in the new
 * workspace, and the old session stays on disk as history.
 */
export function renewAgentRoomConversations(
  rooms: Rooms,
  agentId: string
): { renewed: string[]; busy: string[] } {
  const renewed: string[] = []
  const busy: string[] = []
  for (const room of rooms.repository.listRooms()) {
    if (
      !rooms.repository.getConversationBinding(room.id, agentId) &&
      !rooms.repository.getConversationCreation(room.id, agentId)
    ) {
      continue
    }
    try {
      rooms.renewMemberConversation(room.id, agentId)
      renewed.push(room.id)
    } catch (error) {
      // A member who is gone from the Room has nothing left to renew; a busy one is reported.
      if (error instanceof Error && error.message === 'room_member_busy') {
        busy.push(room.id)
      } else if (!(error instanceof Error) || error.message !== 'room_member_not_found') {
        throw error
      }
    }
  }
  return { renewed, busy }
}
