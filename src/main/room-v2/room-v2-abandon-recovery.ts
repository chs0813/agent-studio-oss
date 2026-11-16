import { isDeepStrictEqual } from 'node:util'
import { RoomRecoveryResolutionSchema } from '../../shared/room-v2-types'
import type { RoomV2Repository } from './room-v2-repository'
import type { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import type { RoomV2NativeConversations } from './room-v2-native-conversations'
import type { RecoveryCandidate } from './room-v2-native-recovery-review'
import { closeFailedRoomRecovery } from './room-v2-native-recovery-close'

/** Only authenticated host entry points construct this decision, never tool arguments. */
export type RoomRecoveryDecision = {
  actor: { kind: 'agent' | 'operator' | 'system'; id: string }
  resolution?: 'superseded'
  evidenceEventId?: string
  note?: string
  assertCurrent: () => void
}
export async function abandonRoomRecovery(
  deps: {
    repository: RoomV2Repository
    kernel: CollaborationKernelRepository
    conversations: RoomV2NativeConversations
    candidate: () => RecoveryCandidate
  },
  roomId: string,
  attentionId: string,
  decision?: RoomRecoveryDecision
) {
  decision?.assertCurrent()
  const candidate = deps.candidate()
  const original = deps.repository.getAttentionItem(roomId, attentionId)!
  const delivery =
    original.source.kind === 'delivery' ? deps.repository.getDeliveryById(original.source.id) : null
  const { binding, adapter } = deps.conversations.recoveryBinding(
    roomId,
    candidate.request.targetAgentId,
    decision
      ? (delivery?.nativeSessionRef ??
          deps.kernel.getWakeReceipt(candidate.request.wakeId)?.executionRef?.sessionId)
      : undefined
  )
  const saved = deps.repository.getConversationBinding(
    roomId,
    candidate.request.targetAgentId,
    candidate.event
  )
  if (!saved) {
    throw new Error('room_native_binding_inactive')
  }
  const sameSession = saved.sessionRef === binding.sessionId
  const inspect = async () =>
    !sameSession
      ? ('unverifiable' as const)
      : ((await adapter
          .inspectExecutionState?.(binding, candidate.turnId)
          .catch(() => 'unverifiable' as const)) ?? 'unverifiable')
  const before = await inspect()
  decision?.assertCurrent()
  const cancelled = deps.repository
    .listDeliveries(candidate.event.id)
    .some(
      (row) => row.wakeId === candidate.request.wakeId && row.reason === 'room_operator_abandoned'
    )
  if (decision?.resolution !== 'superseded' && sameSession && before !== 'exited' && !cancelled) {
    await adapter.abort(binding).catch(() => undefined)
  }
  const after = before === 'exited' ? before : await inspect()
  decision?.assertCurrent()
  if (
    !isDeepStrictEqual(candidate, deps.candidate()) ||
    !isDeepStrictEqual(
      saved,
      deps.repository.getConversationBinding(
        roomId,
        candidate.request.targetAgentId,
        candidate.event
      )
    )
  ) {
    throw new Error('room_recovery_binding_changed')
  }
  // An explicit lead decision may discard a turn that cannot be verified, including one that
  // stopped answering after the abort; only a turn still observed live keeps its fence.
  const discardUnverifiable = !!decision && after === 'unverifiable'
  const released = after === 'exited' || discardUnverifiable
  const now = new Date().toISOString()
  const resolution = decision
    ? RoomRecoveryResolutionSchema.parse({
        decision: decision.resolution ?? 'abandon',
        executionState: after,
        released,
        actor: decision.actor,
        decidedAt: now,
        ...(decision.evidenceEventId ? { evidenceEventId: decision.evidenceEventId } : {}),
        ...(decision.note ? { note: decision.note } : {})
      })
    : undefined
  if (!released) {
    const row = deps.repository
      .listDeliveries(candidate.event.id)
      .find((entry) => entry.wakeId === candidate.request.wakeId)!
    deps.repository.putDelivery({
      ...row,
      reason: 'room_operator_abandoned',
      ...(resolution ? { recoveryResolution: resolution } : {})
    })
    return candidate.event
  }
  return closeFailedRoomRecovery(
    deps.repository,
    deps.kernel,
    roomId,
    attentionId,
    candidate,
    binding.sessionId,
    decision?.resolution === 'superseded'
      ? 'room_recovery_superseded'
      : discardUnverifiable
        ? 'room_recovery_abandoned_unverifiable'
        : 'room_operator_abandoned',
    now,
    false,
    resolution
  )
}
