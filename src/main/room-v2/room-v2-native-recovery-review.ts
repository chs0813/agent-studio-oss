import { roomRecoveryDeliveryText } from './room-v2-delivery-batch'
import { addressedRoomMessage, roomMessageTargetIds } from '../../shared/room-v2-message-targets'
import { stable } from './room-v2-native-delivery-records'
import { matchesRoomDeliveryAttempt } from './room-v2-delivery-attempt'
import type { RoomV2Repository } from './room-v2-repository'
import type { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import type {
  NativeSessionAdapter,
  NativeSessionBinding
} from '../../shared/native-session-adapter-types'
import type { WakeRequest } from '../../shared/agent-studio/collaboration-kernel-types'
import type { RoomV2Event } from '../../shared/room-v2-types'
import type { RoomV2RecoveryReview } from '../../shared/room-v2-api-types'
import {
  roomNativeTurnText,
  type RoomAgentNameResolver,
  type RoomPeerNameResolver
} from './room-v2-native-turn-text'
import { recordRoomRecoveryDiagnostic } from './room-v2-native-diagnostics'

export type RecoveryCandidate = {
  request: WakeRequest
  event: RoomV2Event
  turnId: string
}

export async function reviewRoomNativeRecovery(
  candidate: RecoveryCandidate,
  { binding, adapter }: { binding: NativeSessionBinding; adapter: NativeSessionAdapter },
  describeAgent?: RoomAgentNameResolver,
  describePeers?: RoomPeerNameResolver,
  turnText?: string
): Promise<RoomV2RecoveryReview> {
  const executionState =
    (await adapter
      .inspectExecutionState?.(binding, candidate.turnId)
      .catch(() => 'unverifiable' as const)) ?? 'unverifiable'
  if (!adapter.verifyDurableTurn || !candidate.turnId) {
    recordRoomRecoveryDiagnostic(candidate.request, 'unsupported')
    return { provider: binding.agent, outcome: 'unsupported', replyPreview: null, executionState }
  }
  let receipt: Awaited<ReturnType<NonNullable<NativeSessionAdapter['verifyDurableTurn']>>>
  try {
    receipt = await adapter.verifyDurableTurn(
      binding,
      candidate.turnId,
      turnText ??
        roomNativeTurnText(
          candidate.event,
          describeAgent,
          describePeers?.(candidate.event, candidate.request.targetAgentId)
        )
    )
  } catch (error) {
    recordRoomRecoveryDiagnostic(candidate.request, 'failed', error)
    throw error
  }
  const outcome = receipt?.terminalFailure
    ? 'failed'
    : receipt?.reply.trim()
      ? 'verified'
      : 'unconfirmed'
  recordRoomRecoveryDiagnostic(candidate.request, outcome)
  return {
    provider: binding.agent,
    executionState,
    outcome,
    replyPreview: outcome === 'verified' ? receipt!.reply.slice(0, 240) : null
  }
}

export function roomRecoveryCandidate(
  repository: RoomV2Repository,
  kernel: CollaborationKernelRepository,
  roomId: string,
  attentionId: string,
  forDecision = false
): RecoveryCandidate {
  const attention = repository.getAttentionItem(roomId, attentionId)
  if (attention?.category !== 'human_required' || (!forDecision && attention.status !== 'open')) {
    throw new Error('room_recovery_attention_missing')
  }
  const source =
    attention.source.kind === 'delivery' ? repository.getDeliveryById(attention.source.id) : null
  const request = source?.wakeId ? kernel.getWakeRequest(source.wakeId) : null
  if (
    request?.completionOwner !== 'room_v2' ||
    stable('room-recovery', request.wakeId) !== attentionId ||
    request.correlation.scope.kind !== 'room' ||
    request.correlation.scope.id !== roomId ||
    !request.correlation.causationId
  ) {
    throw new Error('room_recovery_wake_mismatch')
  }
  const current = kernel.getWakeReceipt(request.wakeId)
  const storedEvent = repository.getEventById(roomId, request.correlation.causationId)
  const event =
    storedEvent?.body && roomMessageTargetIds(storedEvent).includes(request.targetAgentId)
      ? addressedRoomMessage(storedEvent, request.targetAgentId)
      : null
  if (
    !current ||
    (current.state !== 'unknown' &&
      !(forDecision && ['failed', 'cancelled'].includes(current.state))) ||
    event?.type !== 'message' ||
    !event.body ||
    event.subjectAgentId !== request.targetAgentId ||
    !matchesRoomDeliveryAttempt(event, request, repository.listDeliveries(event.id))
  ) {
    throw new Error('room_recovery_original_unavailable')
  }
  const delivery = repository
    .listDeliveries(event.id)
    .find((item) => item.wakeId === request.wakeId)
  if (
    !delivery ||
    delivery.id !== stable('room-delivery', request.wakeId) ||
    delivery.agentId !== request.targetAgentId ||
    (!['unknown', 'held'].includes(delivery.status) &&
      !(
        forDecision &&
        delivery.status === 'failed' &&
        ['unverifiable', 'room_operator_abandoned'].includes(delivery.reason ?? '')
      )) ||
    (forDecision && delivery.recoveryResolution?.released) ||
    attention.source.id !== delivery.id
  ) {
    throw new Error('room_recovery_delivery_mismatch')
  }
  const turnId =
    current.executionRef?.turnId ??
    delivery.nativeTurnId ??
    (repository.getConversationBinding(roomId, request.targetAgentId, event)?.provider === 'hermes'
      ? `hermes-receipt:${request.wakeId}`
      : '')
  return { request, event, turnId }
}

/** Read the original candidates without changing their owner or execution identity. */
export function openRoomMemberRecoveryAttention(
  repository: RoomV2Repository,
  kernel: CollaborationKernelRepository,
  roomId: string,
  agentId: string
): string[] {
  return repository.listAttentionItems(roomId).flatMap((item) => {
    if (item.category !== 'human_required' || item.status !== 'open') {
      return []
    }
    try {
      return roomRecoveryCandidate(repository, kernel, roomId, item.id).request.targetAgentId ===
        agentId
        ? [item.id]
        : []
    } catch {
      return []
    }
  })
}

/** Sending and recovery share the original delivery text owner. */
export function roomNativeRecoveryTurnText(
  repository: RoomV2Repository,
  candidate: RecoveryCandidate,
  describeAgent?: RoomAgentNameResolver,
  describePeers?: RoomPeerNameResolver
): string {
  return roomRecoveryDeliveryText(
    { repository, describeAgent, describePeers },
    candidate.event,
    candidate.request
  )
}
