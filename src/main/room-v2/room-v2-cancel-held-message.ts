import type { RoomV2Repository } from './room-v2-repository'

/** Withdraw only a queued leaf; an admitted batch or started turn is never interrupted. */
export function cancelHeldRoomMessage(
  repository: Pick<RoomV2Repository, 'getEventById' | 'listDeliveries' | 'putDelivery'>,
  roomId: string,
  eventId: string,
  reason: string,
  now: string
) {
  const event = repository.getEventById(roomId, eventId)
  if (!event?.subjectAgentId) {
    return false
  }
  const rows = repository
    .listDeliveries(eventId)
    .filter((row) => row.agentId === event.subjectAgentId)
  const leaves = rows.filter(
    (row) => !rows.some((entry) => entry.previousAttemptId === row.attemptId)
  )
  if (
    !leaves.length ||
    leaves.some(
      (row) =>
        !['held', 'cancelled'].includes(row.status) ||
        row.nativeTurnId ||
        row.executionState === 'started' ||
        row.batchDeliveryId
    )
  ) {
    return false
  }
  for (const row of leaves) {
    if (row.status === 'held') {
      repository.putDelivery({
        ...row,
        status: 'cancelled',
        reason,
        executionState: 'not_started',
        updatedAt: now
      })
    }
  }
  return true
}
