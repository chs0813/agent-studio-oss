import { randomUUID } from 'node:crypto'

import { ROOM_LOCAL_OPERATOR_ID } from '../../shared/room-v2-types'
import type { RoomV2Repository } from './room-v2-repository'
import { ROOM_STOPPED_BODY, roomConversationState } from './room-v2-room-halt'

/** Record the operator's Stop once per conversation; a second press before writing again is a no-op. */
export function stopRoomConversation(
  repository: RoomV2Repository,
  roomId: string,
  now: Date
): void {
  const room = repository.getRoom(roomId)
  if (!room) {
    throw new Error('room_not_found')
  }
  if (roomConversationState(repository, roomId).stopped) {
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
    correlationId: `room-correlation-${randomUUID()}`,
    body: ROOM_STOPPED_BODY,
    createdAt: now.toISOString()
  })
}
