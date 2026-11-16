import type { RoomV2ConversationBinding, RoomV2Member } from '../../shared/room-v2-types'

/** Adds the native sessions a Room's active members talk in, so the Room list can show which
 *  Room a pending approval belongs to without opening it. */
export function withConversationSessions<T extends { room: { id: string } }>(
  repository: {
    listMembers(roomId: string): readonly Pick<RoomV2Member, 'agentId' | 'status'>[]
    getConversationBinding(
      roomId: string,
      agentId: string
    ): Pick<RoomV2ConversationBinding, 'sessionRef'> | null
  },
  overview: T
): T & { conversationSessionIds: string[] } {
  const roomId = overview.room.id
  return {
    ...overview,
    conversationSessionIds: repository
      .listMembers(roomId)
      .filter((member) => member.status === 'active')
      .flatMap(
        (member) => repository.getConversationBinding(roomId, member.agentId)?.sessionRef ?? []
      )
  }
}
