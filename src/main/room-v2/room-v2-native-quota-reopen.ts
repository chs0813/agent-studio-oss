import { isDeepStrictEqual } from 'node:util'
import type {
  RoomV2AttentionItem,
  RoomV2ConversationBinding,
  RoomV2Delivery
} from '../../shared/room-v2-types'
import type { WakeRequest } from '../../shared/agent-studio/collaboration-kernel-types'
import type { NativeQuotaIdentity } from '../../shared/native-session-adapter-types'
import type { RoomV2Event } from '../../shared/room-v2-types'
import type { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import { assertMembershipEpoch } from './room-v2-membership'
import { deliveryRecord, stable } from './room-v2-native-delivery-records'
import type { RoomV2Repository } from './room-v2-repository'
import type { RoomV2Database } from './room-v2-database'
import type { RoomV2DomainStore } from './room-v2-domain-store'

/**
 * An unconfirmed Room wake whose provider transcript proves it stopped because
 * the subscription was out of quota. It becomes the same held, not-started delivery the live
 * path writes, so the existing quota monitor resumes it instead of leaving it for manual closure.
 */
export type RoomNativeQuotaReopen = {
  binding: RoomV2ConversationBinding
  /** Held delivery for the same wake, carrying the quota identity and whether work had started. */
  delivery: RoomV2Delivery
  /** The operator recovery item being replaced; must be open and sourced from this delivery. */
  recovery: RoomV2AttentionItem
  /** The resumable held item the quota monitor lists. */
  held: RoomV2AttentionItem
}

export function reopenNativeDeliveryForQuota(
  db: RoomV2Database,
  domain: RoomV2DomainStore,
  { binding, delivery, recovery, held }: RoomNativeQuotaReopen
): void {
  db.exec('BEGIN IMMEDIATE')
  try {
    const previous = domain.listDeliveries(delivery.eventId).find((item) => item.id === delivery.id)
    const pending = domain
      .listAttentionItems(binding.roomId)
      .find((item) => item.id === recovery.id)
    if (
      !isDeepStrictEqual(domain.getConversationBinding(binding.roomId, binding.agentId), binding) ||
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
      !['unknown', 'held'].includes(previous.status) ||
      previous.wakeId !== delivery.wakeId ||
      delivery.status !== 'held' ||
      delivery.reason !== 'quota_exhausted' ||
      !['not_started', 'started'].includes(delivery.executionState ?? '') ||
      !delivery.quotaIdentity ||
      delivery.roomId !== binding.roomId ||
      delivery.agentId !== binding.agentId ||
      pending?.status !== 'open' ||
      pending.source.id !== delivery.id ||
      recovery.status !== 'resolved' ||
      held.status !== 'open' ||
      held.category !== 'held' ||
      held.source.id !== delivery.id
    ) {
      throw new Error('room_recovery_quota_reopen_conflict')
    }
    assertMembershipEpoch(db, binding.roomId, binding.agentId, binding.membershipEpoch)
    // Why: a stale binding cannot be resumed; the provider has stopped, and continuation stays in this session.
    domain.putConversationBinding({
      ...binding,
      status: 'active',
      updatedAt: delivery.updatedAt
    })
    domain.putDelivery(delivery)
    domain.putAttentionItem(recovery)
    if (!domain.listAttentionItems(binding.roomId).some((item) => item.id === held.id)) {
      domain.putAttentionItem(held)
    }
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

/** Turns a provider-proven quota interruption into a resumable hold. False means keep the old path. */
export async function holdVerifiedRoomQuota(input: {
  repository: RoomV2Repository
  kernel: CollaborationKernelRepository
  event: RoomV2Event
  request: WakeRequest
  attentionId: string
  identity: NativeQuotaIdentity | null | undefined
  now: string
  notExecuted?: boolean
  turnId: string
  resetAt?: string
}): Promise<boolean> {
  const { repository, kernel, event, request, attentionId, identity, now } = input
  const binding = repository.getConversationBinding(event.roomId, request.targetAgentId, event)
  const recovery = repository.getAttentionItem(event.roomId, attentionId)
  const current = kernel.getWakeReceipt(request.wakeId)
  if (!identity || !binding || !recovery || !current) {
    return false
  }
  const delivery = {
    ...deliveryRecord(event, request, 'held', now, 'quota_exhausted'),
    executionState: input.notExecuted ? ('not_started' as const) : ('started' as const),
    ...(!input.notExecuted
      ? { nativeSessionRef: binding.sessionRef, nativeTurnId: input.turnId }
      : {}),
    ...(input.resetAt ? { quotaResetAt: input.resetAt } : {}),
    quotaIdentity: identity
  }
  repository.conversationsForEvent(event).reopenForQuota({
    binding,
    delivery,
    recovery: { ...recovery, status: 'resolved', updatedAt: now },
    held: {
      schemaVersion: 2,
      id: stable('room-quota', request.wakeId),
      roomId: event.roomId,
      source: { kind: 'delivery', id: delivery.id },
      category: 'held',
      status: 'open',
      createdAt: now,
      updatedAt: now
    }
  })
  kernel.recordWakeReceipt({
    ...current,
    state: 'held',
    reason: 'quota_exhausted',
    updatedAt: now
  })
  return true
}
