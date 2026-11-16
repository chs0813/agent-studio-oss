import type { RoomV2Runtime } from '../room-v2/room-v2-runtime'
import type { StudioKnowledgeApprovalReader } from '../../shared/studio-knowledge-approval'
import { readStudioKnowledgeApprovalDecision } from './studio-knowledge-approval'

type SourceOwner = Readonly<{
  currentRoomV2: () => Pick<RoomV2Runtime, 'repository'> | null
}>

/** Resolve the current owner per read; never initialize a Room or reopen its database. */
export function createStudioKnowledgeApprovalReader(
  readOwner: () => SourceOwner | null
): StudioKnowledgeApprovalReader {
  return ({ roomId, attentionId }) => {
    const room = readOwner()?.currentRoomV2()
    return room
      ? readStudioKnowledgeApprovalDecision(room.repository, roomId, attentionId)
      : { ok: false, reason: 'studio_owner_unavailable' }
  }
}
