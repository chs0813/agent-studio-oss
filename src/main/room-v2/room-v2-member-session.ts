import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import { roomNativeSessionBinding } from './room-v2-native-context'
import type { RoomV2Repository } from './room-v2-repository'

/**
 * The native session a member uses in one Room, so its model and permissions can be read and set
 * from the Room. Each Room has its own session per member; changing it leaves the member's
 * private chat and other Rooms as they are. Null until the member's first turn in this Room.
 */
export function roomMemberSessionBinding(
  repository: Pick<RoomV2Repository, 'getConversationBinding' | 'getConversationCreation'>,
  roomId: string,
  agentId: string
): NativeSessionBinding | null {
  const saved = repository.getConversationBinding(roomId, agentId)
  const claim = repository.getConversationCreation(roomId, agentId)
  if (
    !saved ||
    saved.status !== 'active' ||
    claim?.state !== 'bound' ||
    claim.context.provider !== saved.provider
  ) {
    return null
  }
  return roomNativeSessionBinding(agentId, saved.sessionRef, claim.context)
}
