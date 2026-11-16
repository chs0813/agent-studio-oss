import type { RoomV2Event } from '../../shared/room-v2-types'
import type { RoomV2Repository } from './room-v2-repository'
import { isRoomPassReply } from '../../shared/room-v2-mention-text'

/** How long the first answer to a multi-member ask waits for the others before going back. */
export const ROOM_ANSWER_BATCH_WAIT_MS = 3 * 60_000

const SETTLED = new Set(['completed', 'failed', 'held', 'cancelled', 'unknown'])
const SCAN_BEFORE = 50

/**
 * One reply that @-named several members (or @所有人) becomes one request per member. Waking the
 * asker once per answer made it reply after every answer, each time without the rest. The
 * answers therefore go back together: earlier ones are folded and the last one wakes the asker,
 * whose turn lists the others as unseen Room messages.
 *
 * - `deliver`: the only, or last pending, answer once every request has settled (or the wait
 *   ran out).
 * - `fold`: an earlier answer that the last one carries; recorded without a wake.
 * - `wait`: other members have not answered yet.
 */
export function answerBatchDecision(
  repository: RoomV2Repository,
  response: RoomV2Event,
  pending: ReadonlySet<string>,
  now: number
): 'deliver' | 'fold' | 'wait' {
  const exchange = response.agentExchange
  const request = exchange && repository.getEventById(response.roomId, exchange.requestId)
  // (pass) means received with nothing to add: it never wakes the asker on its own.
  const passed = isRoomPassReply(response.body)
  if (!request?.causationId) {
    return passed ? 'fold' : 'deliver'
  }
  const events = repository.listEvents(response.roomId, {
    afterSequence: Math.max(0, request.sequence - SCAN_BEFORE)
  }).events
  const siblings = events.filter(
    (event) => event.agentExchange?.phase === 'request' && event.causationId === request.causationId
  )
  if (siblings.length <= 1) {
    return passed ? 'fold' : 'deliver'
  }
  const siblingIds = new Set(siblings.map((event) => event.id))
  const answers = events.filter(
    (event) =>
      event.agentExchange?.phase === 'response' && siblingIds.has(event.agentExchange.requestId)
  )
  const settled = siblings.every((sibling) =>
    repository.listDeliveries(sibling.id).some((delivery) => SETTLED.has(delivery.status))
  )
  const firstAnswerAt = Math.min(...answers.map((event) => Date.parse(event.createdAt)))
  if (!settled && now - firstAnswerAt < ROOM_ANSWER_BATCH_WAIT_MS) {
    return 'wait'
  }
  // The last real answer wakes the asker and carries the rest, passes included, as unseen lines.
  const last = answers.findLast((event) => pending.has(event.id) && !isRoomPassReply(event.body))
  return last?.id === response.id ? 'deliver' : 'fold'
}
