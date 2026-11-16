import type { ManagedAgentInstance } from '../../../../shared/managed-agent-types'
import type {
  RoomV2CreateRequest,
  RoomV2MemberMutationRequest,
  RoomV2Overview,
  RoomV2Snapshot,
  RoomV2UpdateRequest
} from '../../../../shared/room-v2-api-types'
import type { RoomV2Event } from '../../../../shared/room-v2-types'

export type RoomV2WorkspaceModel = Readonly<{
  ready: boolean
  loading: boolean
  timelineLoading: boolean
  mutating: boolean
  error: string | null
  rooms: readonly RoomV2Overview[]
  managedAgents: readonly ManagedAgentInstance[]
  selectedRoomId: string | null
  snapshot: RoomV2Snapshot | null
  events: readonly RoomV2Event[]
  selectRoom: (roomId: string) => void
  refresh: () => Promise<void>
  loadOlder: () => Promise<void>
  createRoom: (request: RoomV2CreateRequest) => Promise<string | null>
  /** Updates the open Room, or the Room a list row names. */
  updateRoom: (request: Omit<RoomV2UpdateRequest, 'roomId'> & { roomId?: string }) => Promise<void>
  duplicateRoom: (title: string) => Promise<void>
  setMember: (request: Omit<RoomV2MemberMutationRequest, 'roomId'>) => Promise<void>
  appendMessage: (body: string, targetAgentIds?: readonly string[] | string) => Promise<void>
  clearError: () => void
}>
