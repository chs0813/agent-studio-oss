import type {
  NativeSessionAdapter,
  NativeSessionBinding,
  NativeSessionDurableTurnReceipt
} from '../../shared/native-session-adapter-types'
import type { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import { readIdleNativeTurn } from '../native-session/native-session-history-recovery'
import type { RecoveryCandidate } from './room-v2-native-recovery-review'
import { closeFailedRoomRecovery } from './room-v2-native-recovery-close'
import type { RoomV2Repository } from './room-v2-repository'

/** The fallback uses the original session; a missing receipt is never itself permission to resend. */
export async function readRoomHistoryRecovery(input: {
  repository: RoomV2Repository
  kernel: CollaborationKernelRepository
  candidate: RecoveryCandidate
  binding: NativeSessionBinding
  adapter: NativeSessionAdapter
  attentionId: string
  text: string
  assertCurrent: () => void
}): Promise<NativeSessionDurableTurnReceipt | null> {
  const { repository, kernel, candidate, binding, adapter, attentionId } = input
  const roomId = candidate.event.roomId
  const attention = repository.getAttentionItem(roomId, attentionId)!
  const result = await readIdleNativeTurn(
    adapter,
    binding,
    input.text,
    candidate.request.createdAt,
    Date.now(),
    {
      turnId: candidate.turnId,
      unknownSince: attention.createdAt,
      contextText: candidate.event.body!
    }
  )
  input.assertCurrent()
  if (result.outcome === 'completed') {
    candidate.turnId ||= result.turnId ?? `history:${result.messageId}`
    return { reply: result.reply, messageId: result.messageId }
  }
  if (result.outcome === 'waiting') {
    throw new Error('room_recovery_history_pending')
  }
  const delivery = repository
    .listDeliveries(candidate.event.id)
    .find((item) => item.wakeId === candidate.request.wakeId)!
  const alreadyRetried = repository
    .listDeliveries(candidate.event.id)
    .some((item) => item.reason === 'room_history_absent')
  const retry = result.outcome === 'absent' && !alreadyRetried
  const now = new Date().toISOString()
  closeFailedRoomRecovery(
    repository,
    kernel,
    roomId,
    attentionId,
    candidate,
    binding.sessionId,
    retry ? 'room_history_absent' : 'unverifiable',
    now,
    result.outcome !== 'absent'
  )
  if (retry) {
    repository.putDelivery({
      ...delivery,
      status: 'held',
      reason: 'room_history_absent',
      executionState: 'not_started',
      updatedAt: now
    })
  }
  return null
}
