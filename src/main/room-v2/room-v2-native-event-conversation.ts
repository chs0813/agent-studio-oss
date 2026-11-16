import type { RoomV2Event } from '../../shared/room-v2-types'
import type { RoomV2Repository } from './room-v2-repository'
import type { RoomV2NativeConversations } from './room-v2-native-conversations'

export function roomNativeConversationForEvent(
  repository: RoomV2Repository,
  conversations: RoomV2NativeConversations,
  event: RoomV2Event
) {
  const scope = repository.eventScopes.resolve(event)
  return scope ? conversations.forItem(event.roomId, scope) : conversations
}
