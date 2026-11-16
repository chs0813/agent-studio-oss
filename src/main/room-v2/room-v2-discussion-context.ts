import type { RoomV2Event } from '../../shared/room-v2-types'
import type { RoomV2Repository } from './room-v2-repository'
import { DISCUSSION_STAGES, discussionReplies } from './room-v2-discussion-plan'

/** The agenda and round 2 carry original suggestions; round 3 carries only its selected issues. */
export function discussionContext(
  repository: RoomV2Repository,
  event: RoomV2Event,
  describeAgent: (id: string) => string | null
): string[] | null {
  if (!event.sourceRef || !DISCUSSION_STAGES.has(event.sourceRef.kind)) {
    return null
  }
  const start = repository.getEventById(event.roomId, event.sourceRef.id)
  if (!start) {
    return []
  }
  const events = repository.listEvents(event.roomId, {
    afterSequence: start.sequence - 1,
    beforeSequence: event.sequence,
    limit: 500
  }).events
  const round =
    event.sourceRef.kind === 'discussion_round'
      ? events.filter(
          (item) => item.sourceRef?.kind === 'discussion_round' && item.sourceRef.id === start.id
        ).length + 2
      : 0
  if (round > 2 || event.sourceRef.kind === 'discussion_review') {
    return []
  }
  const originals =
    event.sourceRef.kind === 'discussion_summary'
      ? events.filter(
          (item) => item.actor.kind === 'agent' && item.type === 'message' && !item.agentExchange
        )
      : discussionReplies(events, start)
  return originals.map(
    (item) => `${describeAgent(item.actor.id) ?? item.actor.id}：${item.body ?? ''}`
  )
}
