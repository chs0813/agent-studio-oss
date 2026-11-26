import { addressedRoomMessage, roomMessageTargetIds } from '../../shared/room-v2-message-targets'
import { createHash } from 'node:crypto'
import { isStudioApprovalReceipt } from '../studio-messaging/studio-approval-receipt'
import type { WakeRequest, WakeReceipt } from '../../shared/agent-studio/collaboration-kernel-types'
import type { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import type { NativeSessionEvent } from '../../shared/native-session-adapter-types'
import {
  RoomV2EventSchema,
  type RoomV2Delivery,
  type RoomV2Event
} from '../../shared/room-v2-types'
import type { OpenRoomConversation } from './room-v2-native-conversations'
import type { RoomV2Repository } from './room-v2-repository'
import { hasDurableRoomReply } from './room-v2-restart-recovery'
import { recordRoomDeliveryDiagnostic, roomNativeOpenError } from './room-v2-native-diagnostics'
import type { ActiveRoomDelivery } from './room-v2-native-delivery-types'

export const ROOM_NATIVE_TTL_MS = 300_000
/** An Agent may work (and wait for approvals) far longer than a wake may wait to start. */
export const ROOM_NATIVE_REPLY_WAIT_MS = 2 * 60 * 60_000
export const ROOM_NATIVE_OPEN_TIMEOUT_MS = 60_000

export function roomNativeRecordWriters(
  kernel: CollaborationKernelRepository,
  repository: RoomV2Repository,
  now: () => Date
) {
  const record = (
    request: WakeRequest,
    state: WakeReceipt['state'],
    executionRef?: WakeReceipt['executionRef'],
    reason?: string
  ): WakeReceipt =>
    kernel.recordWakeReceipt({
      schemaVersion: 1,
      wakeId: request.wakeId,
      targetAgentId: request.targetAgentId,
      state,
      attempt: 1,
      ...(executionRef ? { executionRef } : {}),
      ...(reason ? { reason } : {}),
      updatedAt: now().toISOString()
    })
  const writeDelivery = (
    event: RoomV2Event,
    request: WakeRequest,
    status: RoomV2Delivery['status'],
    reason?: string,
    quotaResetAt?: string
  ) => {
    repository.putDelivery({
      ...deliveryRecord(event, request, status, now().toISOString(), reason),
      ...(quotaResetAt ? { quotaResetAt } : {})
    })
    recordRoomDeliveryDiagnostic(event, request, status, reason)
  }
  const fenceConversation = (roomId: string, agentId: string, event: RoomV2Event): void => {
    const binding = repository.getConversationBinding(roomId, agentId, event)
    if (binding?.status === 'active') {
      repository.putConversationBinding(
        {
          ...binding,
          status: 'stale',
          updatedAt: now().toISOString()
        },
        event
      )
    }
  }
  const writeTerminalFailure = (active: ActiveRoomDelivery, frame: NativeSessionEvent): boolean => {
    const lifecycle = frame.lifecycle
    // A quota stop is a plain failure: the provider's own limit message is the notice.
    const reason = frame.quotaExhausted ? 'quota_exhausted' : 'room_native_turn_failed'
    if (
      !(frame.terminalFailure || frame.quotaExhausted) ||
      lifecycle?.state === 'working' ||
      (!lifecycle && !frame.quotaExhausted)
    ) {
      return false
    }
    const turnId = lifecycle?.turnId ?? active.turn.turnId
    record(
      active.request,
      'failed',
      {
        transport: 'native_session',
        runtimeId: active.opened.runtimeSessionId,
        sessionId: active.opened.binding.sessionId,
        ...(turnId ? { turnId } : {})
      },
      reason
    )
    writeDelivery(active.event, active.request, 'failed', reason)
    return true
  }
  const unknown = (
    event: RoomV2Event,
    request: WakeRequest,
    reason: string,
    status: RoomV2Delivery['status'] = 'unknown',
    quotaResetAt?: string
  ): void => {
    // Fence reuse independently of the kernel write. A terminal wake does not
    // prove that its provider has stopped executing.
    const current = kernel.getWakeReceipt(request.wakeId)
    if (current && hasDurableRoomReply(repository, request, current)) {
      return // Preserve Room's committed success if the subsequent kernel write failed.
    }
    fenceConversation(event.roomId, request.targetAgentId, event)
    if (
      current &&
      ['completed', 'failed', 'cancelled', 'rejected', 'expired'].includes(current.state)
    ) {
      return
    }
    record(request, 'unknown', current?.executionRef, reason)
    writeDelivery(event, request, status, reason, quotaResetAt)
    // Why: an unconfirmed reply is otherwise invisible until the next restart reconciliation.
    openRoomRecoveryAttention(repository, event.roomId, request, true, now().toISOString())
  }

  /** Nothing reached the provider: shown as undelivered, with resend, and the member stays usable. */
  const undelivered = (event: RoomV2Event, request: WakeRequest, reason: string): void =>
    recordUndeliveredRoomMessage(repository, event, request, reason, now().toISOString())
  const openFailed = (event: RoomV2Event, request: WakeRequest, error: unknown): never => {
    const failure = roomNativeOpenError(error, 'room_native_open_failed', request)
    const cause = error instanceof Error && error.cause instanceof Error ? error.cause : error
    const reason =
      failure.message !== 'room_native_tool_reconnect_required' &&
      cause instanceof Error &&
      /^[a-z][a-z0-9_]{2,80}$/.test(cause.message)
        ? cause.message
        : failure.message
    undelivered(event, request, reason)
    throw failure
  }
  return {
    record,
    writeDelivery,
    fenceConversation,
    writeTerminalFailure,
    unknown,
    undelivered,
    openFailed
  }
}

export function requireStoredAddressedEvent(
  repository: RoomV2Repository,
  input: unknown,
  authorizeAgentEvent?: (event: RoomV2Event) => void,
  targetAgentId?: string
): RoomV2Event & { subjectAgentId: string; body: string } {
  const event = RoomV2EventSchema.parse(input)
  const approvalReceipt = isStudioApprovalReceipt(repository, event)
  if (
    event.type !== 'message' ||
    (!['operator', 'agent'].includes(event.actor.kind) && !approvalReceipt) ||
    roomMessageTargetIds(event).length === 0 ||
    !event.body
  ) {
    throw new Error('room_native_message_not_addressed')
  }
  const stored = repository.getEventByIdempotencyKey(event.roomId, event.idempotencyKey)
  if (JSON.stringify(stored) !== JSON.stringify(event)) {
    throw new Error('room_native_message_not_persisted')
  }
  if (event.actor.kind === 'agent' && !approvalReceipt) {
    if (!authorizeAgentEvent) {
      throw new Error('room_agent_action_authority_unavailable')
    }
    authorizeAgentEvent(event)
  }
  if (approvalReceipt) {
    const requester = roomMessageTargetIds(event)[0]
    if (!requester || (targetAgentId && targetAgentId !== requester)) {
      throw new Error('room_native_message_not_addressed')
    }
    return { ...event, subjectAgentId: requester, body: event.body }
  }
  return addressedRoomMessage(event, targetAgentId)
}

export function sameBinding(opened: OpenRoomConversation, frame: NativeSessionEvent): boolean {
  return (
    frame.binding.agent === opened.binding.agent &&
    frame.binding.sessionId === opened.binding.sessionId &&
    (frame.binding.agentInstanceId ?? null) === (opened.binding.agentInstanceId ?? null) &&
    (!frame.binding.managedAgentId ||
      frame.binding.managedAgentId === opened.binding.managedAgentId)
  )
}

export function stable(prefix: string, input: string): string {
  return `${prefix}-${createHash('sha256').update(input).digest('hex')}`
}

export function nativeReplyId(event: RoomV2Event, wakeId: string, turnId: string): string {
  return event.agentExchange?.phase === 'request'
    ? stable('room-a2a-response', event.id)
    : stable('room-reply', `${wakeId}:${turnId}`)
}

/**
 * What the user did in the Room UI (send, create, add member). The product service gives these,
 * and only these, a `room-correlation-` id. Ticket, approval, feedback and inspection posts also
 * use the operator actor, so the actor alone cannot tell the user's own message apart.
 */
export function isOperatorRoomAction(event: RoomV2Event): boolean {
  return (
    event.actor.kind === 'operator' &&
    !event.sourceRef &&
    event.correlationId.startsWith('room-correlation-')
  )
}

export function wakeRequest(
  event: RoomV2Event,
  retry?: { previousAttemptId: string; createdAt: string }
): WakeRequest {
  const key = `${event.id}\u0000${event.subjectAgentId}`
  const id = stable('room-v2-wake', retry ? `${key}\u0000${retry.previousAttemptId}` : key)
  const createdAt = retry?.createdAt ?? event.createdAt
  return {
    schemaVersion: 1,
    wakeId: id,
    correlation: {
      correlationId: event.correlationId,
      causationId: event.id,
      idempotencyKey: id,
      scope: { kind: 'room', id: event.roomId }
    },
    targetAgentId: event.subjectAgentId!,
    conversationKey: stable('room-conversation', `${event.roomId}\u0000${event.subjectAgentId}`),
    purpose: 'room_message',
    ...(isOperatorRoomAction(event) ? { initiator: 'operator' as const } : {}),
    completionOwner: 'room_v2',
    maxAttempts: 1,
    ...(event.agentExchange ? { grantId: event.agentExchange.grantId } : {}),
    createdAt,
    expiresAt: new Date(Date.parse(createdAt) + ROOM_NATIVE_TTL_MS).toISOString()
  }
}

export function deliveryRecord(
  event: RoomV2Event,
  request: WakeRequest,
  status: RoomV2Delivery['status'],
  updatedAt: string,
  reason?: string
): RoomV2Delivery {
  return {
    schemaVersion: 2,
    id: stable('room-delivery', request.wakeId),
    eventId: event.id,
    roomId: event.roomId,
    agentId: request.targetAgentId,
    attemptId: request.wakeId,
    status,
    wakeId: request.wakeId,
    transport: 'native_session',
    ...(reason ? { reason } : {}),
    updatedAt
  }
}

/** Opens the operator's recovery entry for an unconfirmed Room wake; idempotent per wake. */
export function openRoomRecoveryAttention(
  repository: RoomV2Repository,
  roomId: string,
  request: WakeRequest,
  hasEvent: boolean,
  now: string
): void {
  const id = stable('room-recovery', request.wakeId)
  if (repository.listAttentionItems(roomId).some((item) => item.id === id)) {
    return
  }
  repository.putAttentionItem({
    schemaVersion: 2,
    id,
    roomId,
    source: hasEvent
      ? { kind: 'delivery', id: stable('room-delivery', request.wakeId) }
      : { kind: 'wake', id: request.wakeId },
    category: 'human_required',
    status: 'open',
    createdAt: now,
    updatedAt: now
  })
}

/**
 * Records a message the Room could not hand to an Agent before any provider effect.
 * Why: these failures (unknown owner, expired deadline, provider not ready) used to
 * surface only as a dismissible toast, leaving the message looking sent. The failed
 * delivery and its attention item stay until the operator resends, edits or cancels.
 */
export function recordUndeliveredRoomMessage(
  repository: RoomV2Repository,
  event: RoomV2Event,
  request: WakeRequest,
  reason: string,
  now: string
): void {
  repository.putDelivery({
    ...deliveryRecord(event, request, 'failed', now, reason),
    executionState: 'not_started'
  })
  const id = undeliveredAttentionId(request.wakeId)
  if (repository.listAttentionItems(event.roomId).some((item) => item.id === id)) {
    return
  }
  repository.putAttentionItem({
    schemaVersion: 2,
    id,
    roomId: event.roomId,
    // The event, not the delivery: one message can fail for several recipients.
    source: { kind: 'event', id: event.id },
    category: 'delivery_failed',
    status: 'open',
    createdAt: now,
    updatedAt: now
  })
}

export function undeliveredAttentionId(wakeId: string): string {
  return stable('room-undelivered', wakeId)
}
