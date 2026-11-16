import type { AutomationInspectionTicks } from '../automations/automation-inspection-ticks'
import type { RoomV2Repository } from './room-v2-repository'
import type { RoomV2NativeDelivery } from './room-v2-native-delivery'
import { failedAttentionDelivery, roomDeliveryFailurePlan } from './room-v2-delivery-failure-policy'

/** Retry deadlines and lineage remain on the original delivery rows; AutomationService owns time. */
export function startRoomFailedDeliveryRecovery(
  ticks: AutomationInspectionTicks,
  repository: RoomV2Repository,
  delivery: Pick<RoomV2NativeDelivery, 'retryQuotaHeld'>
): () => Promise<void> {
  let pending: Promise<void> | undefined
  let closed = false
  const inspect = async () => {
    for (const room of repository.listRooms()) {
      for (const attention of repository.listAttentionItems(room.id, 'open')) {
        if (closed) {
          return
        }
        if (attention.category !== 'delivery_failed') {
          continue
        }
        const failed = failedAttentionDelivery(repository, attention)
        if (failed?.status !== 'failed' || failed.batchDeliveryId) {
          continue
        }
        const history = repository.listDeliveries(failed.eventId)
        if (
          history.some(
            (row) => row.agentId === failed.agentId && row.previousAttemptId === failed.attemptId
          )
        ) {
          continue
        }
        const plan = roomDeliveryFailurePlan(failed, history)
        if (plan.kind !== 'retry' || Date.now() < Date.parse(plan.dueAt)) {
          continue
        }
        const event = repository.getEventById(room.id, failed.eventId)
        if (
          !event ||
          room.status !== 'active' ||
          !repository
            .listMembers(room.id)
            .some((m) => m.agentId === failed.agentId && m.status === 'active')
        ) {
          continue
        }
        repository.putDelivery({ ...failed, status: 'held', updatedAt: new Date().toISOString() })
        try {
          await delivery.retryQuotaHeld(event, failed.attemptId, failed.agentId)
        } catch {
          // A successor owns any later failure. A rejected admission must not leave the parent held.
          if (
            !repository
              .listDeliveries(failed.eventId)
              .some(
                (row) =>
                  row.agentId === failed.agentId && row.previousAttemptId === failed.attemptId
              )
          ) {
            repository.putDelivery({
              ...failed,
              status: 'failed',
              reason: 'room_failure_retry_unavailable',
              updatedAt: new Date().toISOString()
            })
          }
        }
      }
    }
  }
  const run = () => {
    if (closed || pending) {
      return
    }
    pending = inspect()
      .catch(() => console.warn('[room-v2] failure inspection pending'))
      .finally(() => {
        pending = undefined
      })
  }
  const stopTick = ticks.subscribeTick(run)
  const stopEvents = repository.runtimeEvents.subscribe((events) => {
    if (events?.some((event) => event.kind === 'delivery' && event.state === 'failed')) {
      ticks.wake(run)
    }
  })
  run()
  return async () => {
    closed = true
    stopTick()
    stopEvents()
    await pending
  }
}
