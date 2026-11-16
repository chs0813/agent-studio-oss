import { RoomRecoveryResolutionSchema, type RoomV2Event } from '../../shared/room-v2-types'
import type { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import type { RoomRecoveryDecision } from './room-v2-abandon-recovery'
import { roomRecoveryCandidate } from './room-v2-native-recovery-review'
import type { RoomV2Repository } from './room-v2-repository'

const TERMINAL = ['completed', 'failed', 'cancelled']

/**
 * Closes a recovery item whose original turn can no longer be reached: the member left the Room,
 * or the wake no longer points at a recoverable message. Only an operator decides this; no
 * session is touched, nothing is resent. Returns null when the normal recovery path still applies.
 */
export function closeOrphanRoomRecovery(
  repository: RoomV2Repository,
  kernel: CollaborationKernelRepository,
  roomId: string,
  attentionId: string,
  decision: RoomRecoveryDecision
): RoomV2Event | null {
  const attention = repository.getAttentionItem(roomId, attentionId)
  if (
    decision.actor.kind !== 'operator' ||
    attention?.category !== 'human_required' ||
    attention.status !== 'open' ||
    attention.source.kind !== 'delivery'
  ) {
    return null
  }
  const delivery = repository.getDeliveryById(attention.source.id)
  if (!delivery) {
    return null
  }
  const reason = orphanReason(repository, kernel, roomId, attentionId, delivery.agentId)
  if (!reason) {
    return null
  }
  decision.assertCurrent()
  const now = new Date().toISOString()
  const resolution = RoomRecoveryResolutionSchema.parse({
    decision: 'abandon',
    executionState: 'unverifiable',
    released: true,
    actor: decision.actor,
    decidedAt: now,
    note: decision.note ?? reason
  })
  if (!TERMINAL.includes(delivery.status)) {
    repository.putDelivery({
      ...delivery,
      status: 'failed',
      reason,
      recoveryResolution: resolution,
      updatedAt: now
    })
  }
  const receipt = delivery.wakeId ? kernel.getWakeReceipt(delivery.wakeId) : null
  if (receipt && !TERMINAL.includes(receipt.state)) {
    kernel.recordWakeReceipt({ ...receipt, state: 'failed', reason, updatedAt: now })
  }
  repository.putAttentionItem({
    ...attention,
    status: 'resolved',
    recoveryResolution: resolution,
    updatedAt: now
  })
  const event = repository.getEventById(roomId, delivery.eventId)
  if (!event) {
    throw new Error('room_recovery_original_unavailable')
  }
  return event
}

function orphanReason(
  repository: RoomV2Repository,
  kernel: CollaborationKernelRepository,
  roomId: string,
  attentionId: string,
  agentId: string
): string | null {
  const member = repository
    .listMembers(roomId)
    .some((item) => item.agentId === agentId && item.status === 'active')
  if (!member) {
    return 'room_recovery_member_left'
  }
  try {
    roomRecoveryCandidate(repository, kernel, roomId, attentionId, true)
    return null
  } catch (error) {
    return error instanceof Error && error.message === 'room_recovery_original_unavailable'
      ? 'room_recovery_original_gone'
      : null
  }
}
