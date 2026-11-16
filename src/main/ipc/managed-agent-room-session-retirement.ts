import { z } from 'zod'

export const RoomSessionRetireSchema = z
  .object({ agentId: z.string().min(1).max(200), roomId: z.string().min(1).max(200) })
  .strict()

/** The parts of the Room repository this needs, so callers and tests pass what they have. */
type Repository = {
  getRoom: (roomId: string) => { id: string; status: string } | null
  listMembers: (roomId: string) => readonly { agentId: string; status: string }[]
  getConversationBinding: (roomId: string, agentId: string) => unknown
  conversations: { retire: (roomId: string, agentId: string) => string | null }
}

/**
 * A conversation worth retiring: the Agent still has a session bound in a Room it has left or
 * that was archived. Nothing in an active membership qualifies, so a working session is never
 * offered for removal.
 */
export function roomSessionRetirable(
  repository: Pick<Repository, 'getConversationBinding'>,
  room: { id: string; status: string },
  member: { agentId: string; status: string }
): boolean {
  return (
    (room.status === 'archived' || member.status !== 'active') &&
    Boolean(repository.getConversationBinding(room.id, member.agentId))
  )
}

/**
 * Forget Studio's claim on that session. The provider keeps the old session; a later delivery
 * would open a new one. Only the operator calls this, after seeing the list.
 */
export function retireRoomSession(repository: Repository, input: unknown): { sessionRef: string } {
  const request = RoomSessionRetireSchema.parse(input)
  const room = repository.getRoom(request.roomId)
  const member = repository
    .listMembers(request.roomId)
    .find((entry) => entry.agentId === request.agentId)
  if (!room || !member || !roomSessionRetirable(repository, room, member)) {
    throw new Error('studio_room_session_not_retirable')
  }
  const sessionRef = repository.conversations.retire(request.roomId, request.agentId)
  if (!sessionRef) {
    throw new Error('studio_room_session_not_retirable')
  }
  return { sessionRef }
}
