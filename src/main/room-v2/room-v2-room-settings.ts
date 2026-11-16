import type {
  RoomV2AppendMessageRequest,
  RoomV2UpdateRequest
} from '../../shared/room-v2-api-types'
import type { RoomV2 } from '../../shared/room-v2-types'
import type { RoomV2Repository } from './room-v2-repository'

/**
 * In discussion mode every operator message goes to every active member, whatever it @-names:
 * the round that follows needs all of them. Group mode keeps the explicit targets.
 */
export function discussionRecipients(
  room: RoomV2,
  repository: RoomV2Repository,
  request: RoomV2AppendMessageRequest
): RoomV2AppendMessageRequest {
  if (room.mode !== 'discussion') {
    return request
  }
  const members = repository
    .listMembers(room.id)
    .filter((member) => member.status === 'active')
    .map((member) => member.agentId)
    .sort()
  if (members.length === 0) {
    return request
  }
  return {
    roomId: request.roomId,
    body: request.body,
    targetAgentIds: members,
    idempotencyKey: request.idempotencyKey
  }
}

/** A Room override: `null` clears it, `undefined` keeps the stored value. */
function override(next: number | null | undefined, current: number | undefined) {
  return next === null ? undefined : (next ?? current)
}

/** The Room after an update request; mode and limits change only where the request says so. */
export function mergeRoomUpdate(
  existing: RoomV2,
  request: RoomV2UpdateRequest,
  now: string
): RoomV2 {
  return {
    ...existing,
    title: request.title ?? existing.title,
    goal: request.goal === null ? undefined : (request.goal ?? existing.goal),
    status: request.status ?? existing.status,
    defaultPolicy: request.defaultPolicy ?? existing.defaultPolicy,
    mode: request.mode ?? existing.mode,
    discussionRoundTrips: override(request.discussionRoundTrips, existing.discussionRoundTrips),
    discussionMaxRounds: override(request.discussionMaxRounds, existing.discussionMaxRounds),
    discussionMaxMessages: override(request.discussionMaxMessages, existing.discussionMaxMessages),
    allowAgentMentionAll: request.allowAgentMentionAll ?? existing.allowAgentMentionAll,
    updatedAt: now
  }
}
