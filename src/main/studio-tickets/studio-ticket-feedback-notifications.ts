import { createHash } from 'node:crypto'
import { ROOM_LOCAL_OPERATOR_ID } from '../../shared/room-v2-types'
import type { RoomV2Repository } from '../room-v2/room-v2-repository'

export type StudioTicketFeedbackNotice = {
  key: string
  recipient: string | null
  /** Set when the recipient is reached in their own unit Room instead of the ticket Room. */
  roomId?: string
  body: string
  dueAt: number | null
}
const FEEDBACK_ACTOR_ID = 'studio:ticket-feedback'

/** A feedback notification is durable Room/WP6 information, never an implicit provider turn. */
export function recordStudioTicketFeedback(input: {
  repository: Pick<
    RoomV2Repository,
    'appendEvent' | 'getEventByIdempotencyKey' | 'getRoom' | 'runtimeEvents'
  >
  roomId: string
  correlationId: string
  source: { kind: 'ticket' | 'workflow' | 'task' | 'automation'; id: string }
  notice: StudioTicketFeedbackNotice
  at: string
}): void {
  const { repository, notice, roomId } = input
  if (repository.getRoom(roomId)?.status !== 'active') {
    throw new Error('studio_ticket_feedback_room_unavailable')
  }
  const existing = repository.getEventByIdempotencyKey(roomId, notice.key)
  if (existing) {
    const originalActor =
      (existing.actor.kind === 'system' && existing.actor.id === FEEDBACK_ACTOR_ID) ||
      (existing.actor.kind === 'operator' && existing.actor.id === ROOM_LOCAL_OPERATOR_ID)
    if (
      existing.type !== 'message' ||
      !originalActor ||
      existing.subjectAgentId !== (notice.recipient ?? undefined)
    ) {
      throw new Error('studio_ticket_feedback_event_conflict')
    }
    return
  }
  repository.appendEvent({
    schemaVersion: 2,
    id: `room-ticket-feedback-${createHash('sha256').update(notice.key).digest('hex').slice(0, 32)}`,
    idempotencyKey: notice.key,
    roomId,
    type: 'message',
    actor: { kind: 'system', id: FEEDBACK_ACTOR_ID },
    ...(notice.recipient ? { subjectAgentId: notice.recipient } : {}),
    correlationId: input.correlationId,
    sourceRef: input.source,
    body: notice.body,
    createdAt: input.at
  })
  repository.runtimeEvents.append({
    kind: 'notification',
    level: 'info',
    objectId: notice.key,
    ticketId: input.source.kind === 'ticket' ? input.source.id : null,
    roomId,
    agentId: notice.recipient,
    state: 'feedback_recorded',
    reason: null,
    at: input.at
  })
}
