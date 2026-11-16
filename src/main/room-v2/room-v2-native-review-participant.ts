import type {
  RoomV2CreationContext,
  RoomV2CreationClaim
} from '../../shared/room-v2-conversation-types'
import type { RoomV2ConversationBinding } from '../../shared/room-v2-types'

export function roomNativeReviewParticipant(
  agentId: string,
  context: RoomV2CreationContext,
  claim: RoomV2CreationClaim | null,
  saved: RoomV2ConversationBinding | null
) {
  if (
    !claim ||
    !context.ownerRef ||
    !saved ||
    saved.provider !== context.provider ||
    (saved.membershipEpoch ?? 0) !== (claim.membershipEpoch ?? 0)
  ) {
    throw new Error('workflow_review_room_binding_unavailable')
  }
  return {
    actorId: `studio:managed-agent:${agentId}`,
    systemId: saved.provider,
    sessionId: saved.sessionRef,
    roomBinding: {
      agentId,
      membershipEpoch: saved.membershipEpoch ?? 0,
      capabilityEpoch: saved.capabilityEpoch,
      claimId: claim.claimId,
      ownerRef: context.ownerRef
    }
  }
}
