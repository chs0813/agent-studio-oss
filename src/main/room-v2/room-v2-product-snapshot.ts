import type { RoomV2Repository } from './room-v2-repository'
import type { RoomV2ProductDependencies } from './room-v2-product-dependencies'
import type { RoomV2 } from '../../shared/room-v2-types'
import type { RoomV2Snapshot } from '../../shared/room-v2-api-types'
import { ROOM_LOCAL_OPERATOR_ID as LOCAL_OPERATOR_ID } from '../../shared/room-v2-types'
import { listRoomMemberActivity } from './room-v2-member-activity'
import { mergeRoomAttentionItems } from './room-v2-attention-merge'

export function readRoomProductSnapshot(
  repository: RoomV2Repository,
  dependencies: RoomV2ProductDependencies,
  room: RoomV2
): RoomV2Snapshot {
  const roomId = room.id
  dependencies.repairDeliveryAttention?.(roomId)
  const attentionItems = mergeRoomAttentionItems(
    repository.listAttentionItems(roomId),
    dependencies.listWorkflowAttention?.(roomId) ?? []
  )
  return {
    room,
    members: repository.listMembers(roomId),
    ...(repository.contextPolicy.read(roomId)?.confidentiality === 'non_confidential' &&
    repository.contextPolicy.read(roomId)?.itemSessions
      ? {
          brief: repository.briefs.read(roomId, { kind: 'operator', id: LOCAL_OPERATOR_ID })
        }
      : {}),
    // Why a merge and not a straight read: a native run's gate is projected into the room on
    // every read rather than stored, and the rules for that merge (and why a durable row wins
    // an id collision) live in `mergeRoomAttentionItems` so they are testable on their own.
    attentionItems,
    memberActivity: listRoomMemberActivity(
      repository,
      roomId,
      attentionItems,
      dependencies.readReportedModel
    )
  }
}
