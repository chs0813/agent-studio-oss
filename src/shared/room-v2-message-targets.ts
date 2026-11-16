import type { RoomV2Event } from './room-v2-types'

export function roomMessageTargetIds(
  event: Pick<RoomV2Event, 'subjectAgentId' | 'targetAgentIds'>
): string[] {
  return [...new Set(event.targetAgentIds ?? (event.subjectAgentId ? [event.subjectAgentId] : []))]
}

/** Project one recipient from the immutable stored message, without adding a timeline entry. */
export function addressedRoomMessage(event: RoomV2Event, targetAgentId = event.subjectAgentId) {
  if (!targetAgentId || !event.body || !roomMessageTargetIds(event).includes(targetAgentId)) {
    throw new Error('room_native_message_not_addressed')
  }
  if (event.targetAgentIds && event.actor.kind !== 'operator') {
    throw new Error('room_native_message_not_addressed')
  }
  return { ...event, subjectAgentId: targetAgentId, body: event.body }
}
