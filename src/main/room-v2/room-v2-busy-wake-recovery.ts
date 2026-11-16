import { isDeepStrictEqual } from 'node:util'
import type { NativeSessionExecutionState } from '../../shared/native-session-adapter-types'
import type { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import type { RoomV2Repository } from './room-v2-repository'
import type { RoomV2NativeConversations } from './room-v2-native-conversations'
import { roomNativeRecordWriters, stable } from './room-v2-native-delivery-records'

/** Native exit allows verification; only the existing recovery owner settles the business turn. */
export async function settleExitedRoomWake(
  deps: {
    repository: RoomV2Repository
    kernel: CollaborationKernelRepository
    conversations: RoomV2NativeConversations
    recover(roomId: string, attentionId: string): Promise<unknown>
  },
  roomId: string,
  wakeId: string
): Promise<{ released: boolean; executionState: NativeSessionExecutionState }> {
  const { repository, kernel, conversations } = deps
  const unavailable = { released: false, executionState: 'unverifiable' as const }
  const request = kernel.getWakeRequest(wakeId)
  const receipt = kernel.getWakeReceipt(wakeId)
  const originalEvent = request?.correlation.causationId
    ? repository.getEventById(roomId, request.correlation.causationId)
    : null
  const saved =
    request &&
    repository.getConversationBinding(roomId, request.targetAgentId, originalEvent ?? undefined)
  const scoped = originalEvent ? conversations.forEvent(originalEvent) : conversations
  if (
    request?.completionOwner === 'room_v2' &&
    request.correlation.scope.kind === 'room' &&
    request.correlation.scope.id === roomId &&
    receipt
  ) {
    const eventId = request.correlation.causationId
    const delivery = eventId
      ? repository.listDeliveries(eventId).find((row) => row.wakeId === wakeId)
      : null
    const resolution = delivery?.recoveryResolution
    if (
      resolution?.released &&
      (!receipt.executionRef?.sessionId ||
        receipt.executionRef.sessionId === delivery?.nativeSessionRef)
    ) {
      const reason =
        resolution.decision === 'superseded'
          ? 'room_recovery_superseded'
          : resolution.executionState === 'exited'
            ? 'room_busy_execution_exited'
            : 'room_recovery_abandoned_unverifiable'
      if (
        !['completed', 'rejected', 'expired'].includes(receipt.state) &&
        receipt.reason !== reason
      ) {
        kernel.recordWakeReceipt({
          ...receipt,
          state: receipt.state === 'cancelled' ? 'cancelled' : 'failed',
          reason,
          updatedAt: resolution.decidedAt
        })
      }
      return { released: true, executionState: resolution.executionState }
    }
  }
  if (
    !request ||
    request.completionOwner !== 'room_v2' ||
    request.correlation.scope.kind !== 'room' ||
    request.correlation.scope.id !== roomId ||
    !receipt ||
    !saved ||
    !receipt.executionRef?.sessionId
  ) {
    return unavailable
  }
  const exposeUnverifiable = () => {
    if (receipt.state !== 'cancelled' && receipt.reason !== 'room_operator_abandoned') {
      return
    }
    const eventId = request.correlation.causationId
    const delivery = eventId
      ? repository.listDeliveries(eventId).find((row) => row.wakeId === wakeId)
      : null
    const id = stable('room-recovery', wakeId)
    const existing = repository.getAttentionItem(roomId, id)
    if (!delivery || delivery.recoveryResolution?.released || existing?.status === 'open') {
      return
    }
    const at = new Date().toISOString()
    repository.putAttentionItem({
      ...existing,
      schemaVersion: 2,
      id,
      roomId,
      source: { kind: 'delivery', id: delivery.id },
      category: 'human_required',
      status: 'open',
      createdAt: existing?.createdAt ?? at,
      updatedAt: at
    })
  }
  if (receipt.executionRef.sessionId !== saved.sessionRef) {
    exposeUnverifiable()
    return unavailable
  }
  const { binding, adapter } =
    saved.status === 'stale'
      ? scoped.recoveryBinding(roomId, request.targetAgentId)
      : scoped.quotaRecoveryBinding(roomId, request.targetAgentId)
  const executionState =
    (await adapter
      .inspectExecutionState?.(binding, receipt.executionRef.turnId)
      .catch(() => 'unverifiable' as const)) ?? 'unverifiable'
  if (executionState !== 'exited') {
    exposeUnverifiable()
    return { released: false, executionState }
  }
  if (
    !isDeepStrictEqual(receipt, kernel.getWakeReceipt(wakeId)) ||
    !isDeepStrictEqual(
      saved,
      repository.getConversationBinding(roomId, request.targetAgentId, originalEvent ?? undefined)
    )
  ) {
    return unavailable
  }
  const terminal = (state: string) =>
    ['completed', 'failed', 'cancelled', 'rejected', 'expired'].includes(state)
  if (!terminal(receipt.state)) {
    const event =
      request.correlation.causationId &&
      repository.getEventById(roomId, request.correlation.causationId)
    if (!event) {
      return unavailable
    }
    if (receipt.state !== 'unknown') {
      roomNativeRecordWriters(kernel, repository, () => new Date()).unknown(
        event,
        request,
        'room_busy_execution_exited'
      )
    }
    try {
      await deps.recover(roomId, stable('room-recovery', wakeId))
    } catch {
      return { released: false, executionState }
    }
  }
  const settled = kernel.getWakeReceipt(wakeId)
  const released = !!settled && terminal(settled.state)
  if (released && (settled.state === 'cancelled' || settled.reason === 'room_operator_abandoned')) {
    // A cancelled business turn still needs the native owner's durable exit attestation.
    kernel.recordWakeReceipt({
      ...settled,
      reason: 'room_busy_execution_exited',
      updatedAt: new Date().toISOString()
    })
  }
  return { released, executionState }
}
