import { addressedRoomMessage, roomMessageTargetIds } from '../../shared/room-v2-message-targets'
import { matchesRoomDeliveryAttempt } from './room-v2-delivery-attempt'
import type { WakeRequest, WakeReceipt } from '../../shared/agent-studio/collaboration-kernel-types'
import type { RoomV2Event } from '../../shared/room-v2-types'
import type { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import type { RoomV2Repository } from './room-v2-repository'
import { recordRoomRestartDiagnostic } from './room-v2-native-diagnostics'
import {
  deliveryRecord,
  nativeReplyId,
  openRoomRecoveryAttention,
  stable
} from './room-v2-native-delivery-records'

/** Room's atomic reply + delivery + cursor, not provider Stop/exit or a delivery-only label. */
export function hasDurableRoomReply(
  repository: RoomV2Repository,
  request: WakeRequest,
  receipt: WakeReceipt
): boolean {
  const event = exactEvent(repository, request)
  if (!event) {
    return false
  }
  const delivery = repository
    .listDeliveries(event.id)
    .find((entry) => entry.id === stable('room-delivery', request.wakeId))
  const binding = repository.getConversationBinding(event.roomId, request.targetAgentId, event)
  if (
    !delivery?.nativeTurnId ||
    !delivery.nativeSessionRef ||
    delivery.status !== 'completed' ||
    delivery.wakeId !== request.wakeId ||
    delivery.attemptId !== request.wakeId ||
    delivery.roomId !== event.roomId ||
    delivery.agentId !== request.targetAgentId ||
    delivery.transport !== 'native_session' ||
    binding?.sessionRef !== delivery.nativeSessionRef ||
    binding.lastDeliveredSequence < event.sequence ||
    (receipt.executionRef?.turnId && receipt.executionRef.turnId !== delivery.nativeTurnId) ||
    (receipt.executionRef?.sessionId &&
      receipt.executionRef.sessionId !== delivery.nativeSessionRef)
  ) {
    return false
  }
  const reply = repository.getEventById(
    event.roomId,
    nativeReplyId(event, request.wakeId, delivery.nativeTurnId)
  )
  return (
    !!reply &&
    reply.type === 'message' &&
    reply.actor.kind === 'agent' &&
    reply.actor.id === request.targetAgentId &&
    reply.causationId === event.id &&
    reply.correlationId === event.correlationId &&
    reply.sequence > event.sequence &&
    !!reply.body
  )
}

/** Called once by the desktop Room owner before accepting IPC, never by a provider or timer. */
export function reconcileRoomNativeWakes(
  repository: RoomV2Repository,
  kernel: CollaborationKernelRepository,
  now: string
): void {
  for (const request of [...kernel.listReconciliationWakes(), ...kernel.listUnknownRoomWakes()]) {
    if (request.completionOwner !== 'room_v2') {
      continue
    }
    const current = kernel.getWakeReceipt(request.wakeId)
    if (!current) {
      throw new Error('room_recovery_receipt_missing')
    }
    const failedEvent = exactEvent(repository, request)
    const failedDelivery =
      failedEvent &&
      repository
        .listDeliveries(failedEvent.id)
        .find((entry) => entry.id === stable('room-delivery', request.wakeId))
    const failedBinding =
      failedEvent &&
      repository.getConversationBinding(failedEvent.roomId, request.targetAgentId, failedEvent)
    const failureAttention =
      failedEvent &&
      repository
        .listAttentionItems(failedEvent.roomId)
        .find((item) => item.id === stable('room-recovery', request.wakeId))
    if (
      failedEvent &&
      failedDelivery?.status === 'failed' &&
      failedDelivery.wakeId === request.wakeId &&
      failedDelivery.attemptId === request.wakeId &&
      failedDelivery.transport === 'native_session' &&
      failedDelivery.agentId === request.targetAgentId &&
      failedDelivery.nativeTurnId &&
      failedDelivery.nativeSessionRef &&
      failureAttention?.status === 'resolved' &&
      failureAttention.source.id === failedDelivery.id &&
      failedBinding?.sessionRef === failedDelivery.nativeSessionRef &&
      failedBinding.lastDeliveredSequence >= failedEvent.sequence &&
      (!current.executionRef?.turnId ||
        current.executionRef.turnId === failedDelivery.nativeTurnId) &&
      (!current.executionRef?.sessionId ||
        current.executionRef.sessionId === failedDelivery.nativeSessionRef)
    ) {
      kernel.recordWakeReceipt({
        ...current,
        state: 'failed',
        executionRef: {
          ...(current.executionRef ?? {
            transport: 'native_session' as const,
            runtimeId: failedDelivery.nativeSessionRef
          }),
          sessionId: failedDelivery.nativeSessionRef,
          turnId: failedDelivery.nativeTurnId
        },
        reason: failedDelivery.reason ?? 'native_session_failed',
        updatedAt: now
      })
      continue
    }
    if (hasDurableRoomReply(repository, request, current)) {
      if (request.correlation.scope.kind === 'room') {
        const roomId = request.correlation.scope.id
        const attention = repository
          .listAttentionItems(roomId)
          .find((item) => item.id === stable('room-recovery', request.wakeId))
        if (attention?.status === 'open') {
          repository.putAttentionItem({ ...attention, status: 'resolved', updatedAt: now })
        }
      }
      kernel.recordWakeReceipt({
        ...current,
        state: 'completed',
        reason: 'room_durable_reply_recovered',
        updatedAt: now
      })
      recordRoomRestartDiagnostic(request, 'durable_reply_recovered')
      continue
    }
    const event = exactEvent(repository, request)
    const roomId = request.correlation.scope.kind === 'room' ? request.correlation.scope.id : null
    if (roomId && repository.getRoom(roomId)) {
      const binding = repository.getConversationBinding(
        roomId,
        request.targetAgentId,
        event ?? undefined
      )
      if (binding?.status === 'active') {
        repository.putConversationBinding(
          { ...binding, status: 'stale', updatedAt: now },
          event ?? undefined
        )
      }
      if (event) {
        const existing = repository
          .listDeliveries(event.id)
          .find((entry) => entry.wakeId === request.wakeId)
        // Preserve the original blocker and its timestamp when repairing missing attention.
        if (!existing || !['completed', 'held', 'unknown'].includes(existing.status)) {
          repository.putDelivery(
            deliveryRecord(event, request, 'unknown', now, 'room_native_restart_unconfirmed')
          )
        }
      }
      openRoomRecoveryAttention(repository, roomId, request, Boolean(event), now)
    }
    // Room writes happen first. A crash here is safely replayable, without calling any adapter.
    if (current.state !== 'unknown') {
      kernel.recordWakeReceipt({
        ...current,
        state: 'unknown',
        reason: 'room_native_restart_unconfirmed',
        updatedAt: now
      })
      recordRoomRestartDiagnostic(request, 'unconfirmed')
    }
  }
}

function exactEvent(repository: RoomV2Repository, request: WakeRequest): RoomV2Event | null {
  if (request.correlation.scope.kind !== 'room' || !request.correlation.causationId) {
    return null
  }
  const event = repository.getEventById(
    request.correlation.scope.id,
    request.correlation.causationId
  )
  if (
    !event?.body ||
    !roomMessageTargetIds(event).includes(request.targetAgentId) ||
    (event.targetAgentIds && event.actor.kind !== 'operator')
  ) {
    return null
  }
  const addressed = addressedRoomMessage(event, request.targetAgentId)
  return (event?.actor.kind === 'operator' ||
    (event?.actor.kind === 'agent' && !!event.agentExchange)) &&
    event.type === 'message' &&
    !!event.body &&
    matchesRoomDeliveryAttempt(addressed, request, repository.listDeliveries(event.id))
    ? addressed
    : null
}
