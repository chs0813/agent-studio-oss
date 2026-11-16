import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import type {
  NativeQuotaIdentity,
  NativeSessionExecutionState
} from '../../shared/native-session-adapter-types'
import type { NativeChatQuotaHold } from '../native-chat/native-chat-quota-store'
import type { WakeRequest } from '../../shared/agent-studio/collaboration-kernel-types'
import type { RoomV2Event } from '../../shared/room-v2-types'
import type { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import type { CollaborationWakeCoordinator } from '../collaboration-kernel/collaboration-wake-coordinator'
import type {
  RoomV2NativeConversations,
  OpenRoomConversation
} from './room-v2-native-conversations'
import type { RoomV2Repository } from './room-v2-repository'
import type { RoomV2NativeTurn } from './room-v2-native-turn'
import type { RoomV2NativeReplyBuffer } from './room-v2-native-reply-buffer'
import type { RoomAgentNameResolver, RoomPeerNameResolver } from './room-v2-native-turn-text'
import type { StudioPermissionContext } from '../studio-messaging/studio-tool-permissions'

export type RoomNativeDeliveryDependencies = {
  settleExitedBusyWake: (
    roomId: string,
    wakeId: string
  ) => Promise<{
    released: boolean
    executionState: NativeSessionExecutionState
  }>
  subscribeTick?: (listener: () => void, interval: () => number) => () => void
  capturePermissions?: (roomId: string, agentId: string) => StudioPermissionContext | undefined
  getQuotaHold?: (identity: NativeQuotaIdentity) => NativeChatQuotaHold | null
  repository: RoomV2Repository
  kernel: CollaborationKernelRepository
  coordinator: CollaborationWakeCoordinator
  conversations: RoomV2NativeConversations
  now?: () => Date
  authorizeAgentEvent?: (event: RoomV2Event) => void
  onReplyCommitted?: (event: RoomV2Event) => void
  onConversationIdle?: (binding?: NativeSessionBinding) => void
  describeAgent?: RoomAgentNameResolver
  describePeers?: RoomPeerNameResolver
}

export type ActiveRoomDelivery = {
  readQuotaIdentity?: () => NativeQuotaIdentity | undefined
  permissions?: StudioPermissionContext
  event: RoomV2Event
  request: WakeRequest
  opened: OpenRoomConversation
  turn: RoomV2NativeTurn
  reply: RoomV2NativeReplyBuffer
  remove: () => void
  timer?: ReturnType<typeof setTimeout>
}
