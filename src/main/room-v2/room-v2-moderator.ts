import { randomUUID } from 'node:crypto'

import { ROOM_LOCAL_OPERATOR_ID } from '../../shared/room-v2-types'
import type { RoomV2Repository } from './room-v2-repository'

/** System event bodies for a moderator change; the subject is the new moderator, if any. */
export const ROOM_MODERATOR_SET_BODY = 'room.moderator.set'
export const ROOM_MODERATOR_CLEARED_BODY = 'room.moderator.cleared'

/**
 * Make one active member the Room's moderator, or clear it. A Room has at most one moderator:
 * whoever held it becomes a plain member. Membership itself does not change, so grants and
 * conversations are untouched.
 */
export function setRoomModerator(
  repository: RoomV2Repository,
  roomId: string,
  agentId: string | null,
  now: Date
): void {
  if (!repository.getRoom(roomId)) {
    throw new Error('room_not_found')
  }
  const members = repository.listMembers(roomId)
  const target = agentId
    ? members.find((member) => member.agentId === agentId && member.status === 'active')
    : null
  if (agentId && !target) {
    throw new Error('room_member_not_found')
  }
  const current = members.filter((member) => member.role === 'moderator')
  if (
    (target && target.role === 'moderator' && current.length === 1) ||
    (!target && current.length === 0)
  ) {
    return
  }
  for (const member of current) {
    if (member.agentId !== agentId) {
      repository.putMember({ ...member, role: 'member' })
    }
  }
  const id = `room-event-${randomUUID()}`
  const event = {
    schemaVersion: 2,
    id,
    idempotencyKey: id,
    roomId,
    type: 'system',
    actor: { kind: 'operator', id: ROOM_LOCAL_OPERATOR_ID },
    ...(target ? { subjectAgentId: target.agentId } : {}),
    correlationId: `room-correlation-${randomUUID()}`,
    body: target ? ROOM_MODERATOR_SET_BODY : ROOM_MODERATOR_CLEARED_BODY,
    createdAt: now.toISOString()
  } as const
  if (target) {
    repository.putMemberWithEvent({ ...target, role: 'moderator' }, event)
  } else {
    repository.appendEvent(event)
  }
}
