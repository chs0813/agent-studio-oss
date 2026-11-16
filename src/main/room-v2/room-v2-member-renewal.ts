import { randomUUID } from 'node:crypto'

import { ROOM_LOCAL_OPERATOR_ID } from '../../shared/room-v2-types'
import type { RoomV2Repository } from './room-v2-repository'
import { listRoomMemberActivity } from './room-v2-member-activity'

export const ROOM_MEMBER_RENEWED_BODY = 'room.member.conversation_renewed'

/**
 * The member's 「換新會話」: its next message in this Room opens a new native session, for any
 * system. Refused while the member is answering, so a reply in flight is never cut off from the
 * conversation it belongs to.
 */
export function renewRoomMemberConversation(
  repository: RoomV2Repository,
  input: { roomId: string; agentId: string; delivering: boolean; now: Date }
): void {
  const { roomId, agentId } = input
  if (!repository.getRoom(roomId)) {
    throw new Error('room_not_found')
  }
  const member = repository.listMembers(roomId).find((entry) => entry.agentId === agentId)
  if (member?.status !== 'active') {
    throw new Error('room_member_not_found')
  }
  const working = listRoomMemberActivity(repository, roomId).some(
    (activity) => activity.agentId === agentId && activity.state === 'working'
  )
  if (input.delivering || working) {
    throw new Error('room_member_busy')
  }
  if (repository.conversations.retire(roomId, agentId) === null) {
    return
  }
  const id = `room-event-${randomUUID()}`
  repository.appendEvent({
    schemaVersion: 2,
    id,
    idempotencyKey: id,
    roomId,
    type: 'system',
    actor: { kind: 'operator', id: ROOM_LOCAL_OPERATOR_ID },
    subjectAgentId: agentId,
    correlationId: `room-correlation-${randomUUID()}`,
    body: ROOM_MEMBER_RENEWED_BODY,
    createdAt: input.now.toISOString()
  })
}
