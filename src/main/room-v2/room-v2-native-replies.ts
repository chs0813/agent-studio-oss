import { isDeepStrictEqual } from 'node:util'
import type { StudioRoomPermissionReceipt } from '../../shared/studio-room-permissions'
import { studioRoomPermissionReceipt } from '../studio-messaging/studio-room-permissions'
import {
  RoomV2EventDraftSchema,
  type RoomV2ConversationBinding,
  type RoomV2AttentionItem,
  type RoomV2Delivery,
  type RoomV2Event
} from '../../shared/room-v2-types'
import type { WakeRequest } from '../../shared/agent-studio/collaboration-kernel-types'
import type { RoomV2Database } from './room-v2-database'
import type { RoomV2DomainStore } from './room-v2-domain-store'
import type { RoomV2EventStore } from './room-v2-event-store'
import type { RoomV2Repository } from './room-v2-repository'
import { deliveryRecord, nativeReplyId, wakeRequest } from './room-v2-native-delivery-records'
import { assertMembershipEpoch } from './room-v2-membership'
import { recordRoomDeliveryDiagnostic } from './room-v2-native-diagnostics'
import type {
  ActiveRoomDelivery,
  RoomNativeDeliveryDependencies
} from './room-v2-native-delivery-types'

export function commitBufferedNativeReply(
  deps: RoomNativeDeliveryDependencies,
  active: ActiveRoomDelivery,
  now: string
): RoomV2Event | null {
  const structuredReply =
    active.event.agentExchange?.phase === 'request'
      ? deps.repository.getEventById(
          active.event.roomId,
          nativeReplyId(active.event, active.request.wakeId, active.turn.turnId!)
        )
      : null
  const body = active.reply.body || structuredReply?.body
  if (!body || body.length > 12_000) {
    return null
  }
  deps.conversations
    .forEvent(active.event)
    .assertCurrent(active.event.roomId, active.request.targetAgentId, active.opened)
  return commitNativeReply(
    deps.repository,
    active.event,
    active.request,
    body,
    active.turn.turnId!,
    now,
    false,
    studioRoomPermissionReceipt(active.permissions, active.request.targetAgentId)
  )
}

export function commitNativeReply(
  repository: RoomV2Repository,
  event: RoomV2Event,
  request: WakeRequest,
  body: string,
  turnId: string,
  now: string,
  recovered = false,
  permissionReceipt?: StudioRoomPermissionReceipt
): RoomV2Event {
  const exchange = event.agentExchange?.phase === 'request' ? event.agentExchange : undefined
  const id = nativeReplyId(event, request.wakeId, turnId)
  const saved = repository.getConversationBinding(event.roomId, request.targetAgentId, event)!
  const binding = recovered ? { ...saved, status: 'active' as const } : saved
  const existing = exchange ? repository.getEventById(event.roomId, id) : null
  const { sequence: _sequence, ...existingDraft } = existing ?? { sequence: 0 }
  // An explicit structured reply and the terminal provider response must share one return wake.
  repository.completeNativeDelivery({
    reply: existing
      ? existingDraft
      : {
          schemaVersion: 2,
          id,
          idempotencyKey: id,
          roomId: event.roomId,
          type: 'message',
          actor: { kind: 'agent', id: request.targetAgentId },
          body,
          ...(permissionReceipt ? { permissionReceipt } : {}),
          correlationId: event.correlationId,
          causationId: event.id,
          replyToMessageId: event.id,
          ...(exchange
            ? {
                subjectAgentId: exchange.requesterId,
                agentExchange: { ...exchange, phase: 'response' }
              }
            : {}),
          createdAt: now
        },
    binding: {
      ...binding,
      lastDeliveredSequence: Math.max(binding.lastDeliveredSequence, event.sequence),
      updatedAt: now
    },
    delivery: {
      ...deliveryRecord(event, request, 'completed', now),
      nativeTurnId: turnId,
      nativeSessionRef: binding.sessionRef
    },
    expectedCurrentStatus: recovered ? 'stale' : 'active'
  })
  recordRoomDeliveryDiagnostic(event, request, 'completed')
  return repository.getEventById(event.roomId, id)!
}

/** All three facts share Room's SQLite transaction; only publish events after COMMIT. */
export type RoomNativeCompletion = {
  reply: unknown
  binding: RoomV2ConversationBinding
  delivery: RoomV2Delivery
  expectedCurrentStatus?: 'active' | 'stale'
}

export function completeNativeDelivery(
  db: RoomV2Database,
  events: RoomV2EventStore,
  domain: RoomV2DomainStore,
  { reply, binding, delivery, expectedCurrentStatus = 'active' }: RoomNativeCompletion
): void {
  const event = RoomV2EventDraftSchema.parse(reply)
  if (
    event.roomId !== binding.roomId ||
    delivery.roomId !== binding.roomId ||
    event.actor.kind !== 'agent' ||
    event.actor.id !== binding.agentId ||
    delivery.agentId !== binding.agentId ||
    event.causationId !== delivery.eventId ||
    delivery.status !== 'completed'
  ) {
    throw new Error('room_native_completion_identity_conflict')
  }
  let results: ReturnType<RoomV2EventStore['appendWithoutTransaction']>
  db.exec('BEGIN IMMEDIATE')
  try {
    const room = db.prepare('SELECT status FROM rooms WHERE room_id = ?').get(binding.roomId) as
      | { status: string }
      | undefined
    const member = db
      .prepare('SELECT status FROM room_members WHERE room_id = ? AND agent_id = ?')
      .get(binding.roomId, binding.agentId) as { status: string } | undefined
    const current = domain.getConversationBinding(binding.roomId, binding.agentId)
    if (
      room?.status !== 'active' ||
      member?.status !== 'active' ||
      current?.status !== expectedCurrentStatus ||
      binding.status !== 'active'
    ) {
      throw new Error('room_native_completion_revoked')
    }
    assertMembershipEpoch(db, binding.roomId, binding.agentId, binding.membershipEpoch)
    if (expectedCurrentStatus === 'stale') {
      const previous = domain
        .listDeliveries(delivery.eventId)
        .find((item) => item.id === delivery.id)
      if (
        previous?.wakeId !== delivery.wakeId ||
        (previous?.nativeSessionRef !== undefined &&
          previous.nativeSessionRef !== binding.sessionRef) ||
        !previous ||
        !['unknown', 'held'].includes(previous.status)
      ) {
        throw new Error('room_recovery_delivery_mismatch')
      }
    }
    results = events.appendWithoutTransaction([event])
    const committedEvent = results[0]?.event
    if (!committedEvent) {
      throw new Error('room_native_completion_reply_missing')
    }
    const followUpRequest =
      committedEvent.agentExchange?.phase === 'response' &&
      !db
        .prepare("SELECT 1 FROM rooms WHERE room_id = ? AND idempotency_key LIKE 'agent-direct-%'")
        .get(committedEvent.roomId)
        ? wakeRequest(committedEvent)
        : null
    const followUpDelivery = followUpRequest
      ? deliveryRecord(committedEvent, followUpRequest, 'pending', delivery.updatedAt)
      : null
    domain.putConversationBinding(binding)
    domain.putDelivery(delivery)
    if (
      followUpDelivery &&
      !domain.listDeliveries(event.id).some((item) => item.id === followUpDelivery.id)
    ) {
      domain.putDelivery(followUpDelivery)
    }
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
  events.publishCommitted(results)
}

/** Terminal provider proof consumes the original prompt without fabricating a reply. */
export type RoomNativeFailureRecovery = {
  binding: RoomV2ConversationBinding
  delivery: RoomV2Delivery
  attention: RoomV2AttentionItem
  sequence: number
  keepFenced?: boolean
}

export function failNativeDelivery(
  db: RoomV2Database,
  domain: RoomV2DomainStore,
  { binding, delivery, attention, sequence, keepFenced }: RoomNativeFailureRecovery
): void {
  db.exec('BEGIN IMMEDIATE')
  try {
    const current = domain.getConversationBinding(binding.roomId, binding.agentId)
    const previous = domain.listDeliveries(delivery.eventId).find((item) => item.id === delivery.id)
    const pending = domain
      .listAttentionItems(binding.roomId)
      .find((item) => item.id === attention.id)
    const explicitDiscard = !!delivery.recoveryResolution?.released
    if (
      !isDeepStrictEqual(current, binding) ||
      // A member with several unproven turns is reactivated by the first one closed.
      !['stale', 'active'].includes(binding.status) ||
      !db
        .prepare("SELECT 1 FROM rooms WHERE room_id = ? AND status = 'active'")
        .get(binding.roomId) ||
      !db
        .prepare(
          "SELECT 1 FROM room_members WHERE room_id = ? AND agent_id = ? AND status = 'active'"
        )
        .get(binding.roomId, binding.agentId) ||
      !previous ||
      (!['unknown', 'held'].includes(previous.status) &&
        !(explicitDiscard && previous.status === 'failed')) ||
      previous.wakeId !== delivery.wakeId ||
      delivery.status !== 'failed' ||
      delivery.roomId !== binding.roomId ||
      delivery.agentId !== binding.agentId ||
      (!explicitDiscard && delivery.nativeSessionRef !== binding.sessionRef) ||
      !delivery.nativeTurnId ||
      (previous.nativeSessionRef !== undefined &&
        previous.nativeSessionRef !== delivery.nativeSessionRef) ||
      (previous.nativeTurnId !== undefined && previous.nativeTurnId !== delivery.nativeTurnId) ||
      !pending ||
      (pending.status !== 'open' && !explicitDiscard) ||
      pending.source.id !== delivery.id ||
      attention.status !== 'resolved'
    ) {
      throw new Error('room_recovery_failure_identity_conflict')
    }
    assertMembershipEpoch(db, binding.roomId, binding.agentId, binding.membershipEpoch)
    if (delivery.nativeSessionRef === binding.sessionRef) {
      domain.putConversationBinding({
        ...binding,
        status: keepFenced ? 'stale' : 'active',
        lastDeliveredSequence: Math.max(binding.lastDeliveredSequence, sequence),
        updatedAt: delivery.updatedAt
      })
    }
    domain.putDelivery(delivery)
    domain.putAttentionItem(attention)
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}
