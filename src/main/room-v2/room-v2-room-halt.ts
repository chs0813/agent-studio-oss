import { DISCUSSION_STAGES } from './room-v2-discussion-plan'
import type { RoomV2Event } from '../../shared/room-v2-types'
import type { RoomV2Repository } from './room-v2-repository'

/** Body of the system event the Room's Stop button writes. */
export const ROOM_STOPPED_BODY = 'room.stopped'
const SCAN = 300

/** Messages Studio writes on the operator's behalf; none of them is the operator speaking. */
export function isStudioOpened(event: RoomV2Event): boolean {
  const kind = event.sourceRef?.kind
  return (
    !!kind &&
    (DISCUSSION_STAGES.has(kind) ||
      kind === 'ticket' ||
      kind === 'approval' ||
      kind === 'discussion_report')
  )
}

/** An operator message the operator typed, not a round, memo request or ticket from Studio. */
export function isOperatorTurn(event: RoomV2Event): boolean {
  return event.type === 'message' && event.actor.kind === 'operator' && !isStudioOpened(event)
}

/**
 * Where the Room's conversation stands: the latest message the operator typed and whether Stop
 * was pressed after it. Stop holds until the operator writes again.
 */
export function roomConversationState(
  repository: RoomV2Repository,
  roomId: string
): { latestOperatorMessageId: string | null; stopped: boolean } {
  const events = repository.listEvents(roomId, {
    beforeSequence: Number.MAX_SAFE_INTEGER,
    limit: SCAN
  }).events
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index]
    if (event.type === 'system' && event.body === ROOM_STOPPED_BODY) {
      const earlier = events.slice(0, index).findLast(isOperatorTurn)
      return { latestOperatorMessageId: earlier?.id ?? null, stopped: true }
    }
    if (isOperatorTurn(event)) {
      return { latestOperatorMessageId: event.id, stopped: false }
    }
  }
  return { latestOperatorMessageId: null, stopped: false }
}
