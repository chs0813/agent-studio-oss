import type {
  NativeSessionAdapterCapabilities,
  GrantAction
} from './agent-studio/collaboration-kernel-types'
import type { RoomV2, RoomV2Member } from './room-v2-types'
import type { RoomV2OperatorGrant } from './room-v2-api-types'
import type { ExecutionHostId } from './execution-host'
import type { NativeSessionHostPolicyFacts } from './native-session-adapter-types'
import type { NativeSessionRuntimeFacts } from './native-session-runtime-facts'

export type ManagedAgentProjectMembershipStatus =
  | 'member'
  | 'not-member'
  | 'not-project-scoped'
  | 'unconfirmed'

export type ManagedAgentAccessSnapshot = {
  observedAt: string
  roomAuthorityAvailable: boolean
  agents: {
    agentId: string
    capabilities: NativeSessionAdapterCapabilities | null
    hostPolicy?: NativeSessionHostPolicyFacts | null
    runtimeFacts?: NativeSessionRuntimeFacts | null
    workspace?: {
      id: string
      path: string | null
      hostId: ExecutionHostId | null
      project?: { id: string; displayName: string; hostSetupId: string } | null
      projectMembership?: ManagedAgentProjectMembershipStatus
    }
    rooms: {
      roomId: string
      title: string
      roomStatus: RoomV2['status']
      memberStatus: RoomV2Member['status']
      runtimeFacts?: NativeSessionRuntimeFacts | null
      /** A session is still bound in a Room the Agent left or that was archived. */
      sessionRetirable?: boolean
      /** Where the Room session runs, when the provider reports it and it is not the Agent's workspace. */
      sessionDirectoryKept?: string
      grants: readonly RoomV2OperatorGrant[]
    }[]
  }[]
}

export function usableRoomGrantActions(
  room: ManagedAgentAccessSnapshot['agents'][number]['rooms'][number],
  grant: RoomV2OperatorGrant,
  now: number
): readonly GrantAction[] {
  if (
    room.roomStatus !== 'active' ||
    room.memberStatus !== 'active' ||
    grant.status !== 'active' ||
    !grant.actions ||
    (grant.notBefore !== undefined && !(Date.parse(grant.notBefore) <= now)) ||
    (grant.expiresAt !== undefined && !(Date.parse(grant.expiresAt) > now))
  ) {
    return []
  }
  return grant.actions.filter(
    (action) => grant.remainingRoundTrips > 0 || (action !== 'room.post' && action !== 'room.wake')
  )
}
