import type { RoomV2Event, RoomRecoveryResolution } from '../../shared/room-v2-types'
import type { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import { recordRoomRecoveryDiagnostic } from './room-v2-native-diagnostics'
import type { RecoveryCandidate } from './room-v2-native-recovery-review'
import type { RoomV2Repository } from './room-v2-repository'
import { undeliveredAttentionId } from './room-v2-native-delivery-records'

/** Closes an exact Room wake as failed once recovery proved it cannot complete or be resumed. */
export function closeFailedRoomRecovery(
  repository: RoomV2Repository,
  kernel: CollaborationKernelRepository,
  roomId: string,
  attentionId: string,
  candidate: RecoveryCandidate,
  sessionId: string,
  reason: string,
  now: string,
  keepFenced = false,
  recoveryResolution?: RoomRecoveryResolution
): RoomV2Event {
  const saved = repository.getConversationBinding(
    roomId,
    candidate.request.targetAgentId,
    candidate.event
  )!
  const delivery = repository
    .listDeliveries(candidate.event.id)
    .find((item) => item.wakeId === candidate.request.wakeId)!
  const attention = repository.listAttentionItems(roomId).find((item) => item.id === attentionId)!
  const current = kernel.getWakeReceipt(candidate.request.wakeId)!
  repository.failNativeDelivery({
    binding: saved,
    delivery: {
      ...delivery,
      ...(recoveryResolution ? { recoveryResolution } : {}),
      status: 'failed',
      reason,
      // A wake that never reached a provider turn has no turn id; the record still needs one.
      nativeTurnId: candidate.turnId || `room-abandoned:${candidate.request.wakeId}`,
      nativeSessionRef: sessionId,
      updatedAt: now
    },
    attention: { ...attention, status: 'resolved', updatedAt: now },
    sequence: candidate.event.sequence,
    keepFenced
  })
  kernel.recordWakeReceipt({
    ...current,
    state: current.state === 'cancelled' && recoveryResolution?.released ? 'cancelled' : 'failed',
    executionRef: {
      ...(current.executionRef ?? {
        transport: 'native_session' as const,
        runtimeId: sessionId
      }),
      sessionId,
      ...(candidate.turnId ? { turnId: candidate.turnId } : {})
    },
    reason,
    updatedAt: now
  })
  recordRoomRecoveryDiagnostic(candidate.request, 'failed')
  if (reason === 'unverifiable') {
    repository.putAttentionItem({
      schemaVersion: 2,
      id: undeliveredAttentionId(candidate.request.wakeId),
      roomId,
      source: { kind: 'event', id: candidate.event.id },
      category: 'delivery_failed',
      status: 'open',
      createdAt: now,
      updatedAt: now
    })
  }
  return candidate.event
}
