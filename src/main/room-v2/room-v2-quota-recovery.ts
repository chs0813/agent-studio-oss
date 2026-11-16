import type { RoomV2QuotaRecoveryPreview } from '../../shared/room-v2-api-types'
import type { WakeReceipt } from '../../shared/agent-studio/collaboration-kernel-types'
import { roomMessageTargetIds } from '../../shared/room-v2-message-targets'
import type { RoomV2Repository } from './room-v2-repository'
import type { RoomV2NativeConversations } from './room-v2-native-conversations'
import type { RoomV2NativeDelivery } from './room-v2-native-delivery'
import type { RoomV2NativeRuntimeOptions } from './room-v2-runtime-options'
import type { AutomationInspectionTicks } from '../automations/automation-inspection-ticks'
import {
  StudioQuotaRecoveryMonitor,
  type StudioQuotaRecoveryCandidate
} from '../studio-ops/studio-quota-recovery-monitor'

/** Resends unstarted messages and continues interrupted work through the same delivery owner. */
export class RoomV2QuotaRecovery {
  private readonly pending = new Map<string, Promise<WakeReceipt>>()

  constructor(
    private readonly repository: RoomV2Repository,
    private readonly conversations: RoomV2NativeConversations,
    private readonly delivery: RoomV2NativeDelivery,
    private readonly quota: Pick<
      RoomV2NativeRuntimeOptions,
      'previewQuotaRecovery' | 'recoverQuota'
    >
  ) {}

  async preview(roomId: string, attentionId: string): Promise<RoomV2QuotaRecoveryPreview> {
    if (!this.quota.previewQuotaRecovery) {
      throw new Error('room_quota_recovery_unavailable')
    }
    const candidate = await this.candidate(roomId, attentionId)
    const privateMessages = await this.quota.previewQuotaRecovery(candidate.binding)
    await this.candidate(roomId, attentionId)
    return {
      roomTitle: this.repository.getRoom(roomId)?.title ?? roomId,
      pausedAt: candidate.delivery.updatedAt,
      eventId: candidate.event.id,
      agentId: candidate.delivery.agentId,
      text: candidate.event.body?.slice(0, 240) ?? '',
      privateMessages
    }
  }

  resume(
    roomId: string,
    attentionId: string,
    expectedItemIds: readonly string[]
  ): Promise<WakeReceipt> {
    return this.track(roomId, attentionId, () =>
      this.resumeOnce(roomId, attentionId, expectedItemIds)
    )
  }

  private track(
    roomId: string,
    attentionId: string,
    recover: () => Promise<WakeReceipt>
  ): Promise<WakeReceipt> {
    const key = JSON.stringify([roomId, attentionId])
    const existing = this.pending.get(key)
    if (existing) {
      return existing
    }
    const operation = recover().finally(() => this.pending.delete(key))
    this.pending.set(key, operation)
    return operation
  }

  automaticCandidates(): StudioQuotaRecoveryCandidate[] {
    return this.repository.listQuotaHeldDeliveries().flatMap((delivery) => {
      const attention = this.repository
        .listAttentionItems(delivery.roomId)
        .find(
          (item) =>
            item.status === 'open' &&
            item.category === 'held' &&
            item.source.kind === 'delivery' &&
            item.source.id === delivery.id
        )
      if (
        !attention ||
        !delivery.quotaIdentity ||
        (delivery.executionState === 'started' &&
          (!delivery.nativeSessionRef || !delivery.nativeTurnId))
      ) {
        return []
      }
      try {
        const { binding, adapter } = this.conversations.quotaRecoveryBinding(
          delivery.roomId,
          delivery.agentId
        )
        return [
          {
            binding,
            identity: delivery.quotaIdentity,
            currentIdentity: async () => (await adapter.getQuotaIdentity?.(binding)) ?? null,
            ...(delivery.quotaResetAt ? { resetAt: delivery.quotaResetAt } : {}),
            resume: async () => {
              if (this.delivery.hasActiveDelivery(delivery.roomId, delivery.agentId)) {
                return false
              }
              const receipt = await this.track(delivery.roomId, attention.id, () =>
                this.retryConfirmed(delivery.roomId, attention.id)
              )
              return ['starting', 'running', 'completed'].includes(receipt.state)
            }
          }
        ]
      } catch {
        return []
      }
    })
  }

  private async resumeOnce(
    roomId: string,
    attentionId: string,
    expectedItemIds: readonly string[]
  ): Promise<WakeReceipt> {
    if (!this.quota.recoverQuota) {
      throw new Error('room_quota_recovery_unavailable')
    }
    const candidate = await this.candidate(roomId, attentionId)
    if (
      !(await this.quota.recoverQuota(candidate.binding, expectedItemIds, candidate.heldIdentity))
    ) {
      throw new Error('native_quota_not_recovered')
    }
    return this.retryConfirmed(roomId, attentionId)
  }

  private async retryConfirmed(roomId: string, attentionId: string): Promise<WakeReceipt> {
    const current = await this.candidate(roomId, attentionId)
    return this.delivery.retryQuotaHeld(
      current.event,
      current.delivery.attemptId,
      current.delivery.agentId,
      current.identity
    )
  }

  private async candidate(roomId: string, attentionId: string) {
    const attention = this.repository
      .listAttentionItems(roomId)
      .find((item) => item.id === attentionId)
    const delivery =
      attention?.source.kind === 'delivery'
        ? this.repository.getDeliveryById(attention.source.id)
        : null
    if (
      attention?.status !== 'open' ||
      attention.category !== 'held' ||
      delivery?.roomId !== roomId ||
      delivery.status !== 'held' ||
      delivery.reason !== 'quota_exhausted' ||
      !['not_started', 'started'].includes(delivery.executionState ?? '') ||
      !delivery.quotaIdentity ||
      (delivery.executionState === 'started' &&
        (!delivery.nativeSessionRef || !delivery.nativeTurnId)) ||
      this.repository
        .listDeliveries(delivery.eventId)
        .some((item) => item.previousAttemptId === delivery.attemptId)
    ) {
      throw new Error('room_quota_retry_execution_unconfirmed')
    }
    const event = this.repository.getEventById(roomId, delivery.eventId)
    if (
      event?.type !== 'message' ||
      !event.body ||
      !roomMessageTargetIds(event).includes(delivery.agentId)
    ) {
      throw new Error('room_recovery_original_unavailable')
    }
    const { binding, adapter } = this.conversations.quotaRecoveryBinding(roomId, delivery.agentId)
    if (delivery.executionState === 'started' && binding.sessionId !== delivery.nativeSessionRef) {
      throw new Error('room_quota_continuation_session_changed')
    }
    // Why: after a subscription switch (automatic or by hand) the held message continues on the
    // account now signed in, as private queues do; requiring the exhausted account kept it held.
    // The send still stops if the account changes again after this read.
    const identity = await adapter.getQuotaIdentity?.(binding)
    if (!identity || identity.provider !== delivery.quotaIdentity.provider) {
      throw new Error('room_quota_identity_changed')
    }
    if (
      JSON.stringify(this.repository.getDeliveryById(delivery.id)) !== JSON.stringify(delivery) ||
      this.repository.listAttentionItems(roomId).find((item) => item.id === attentionId)?.status !==
        'open'
    ) {
      throw new Error('room_quota_retry_execution_unconfirmed')
    }
    return { delivery, event, binding, heldIdentity: delivery.quotaIdentity, identity }
  }
}

/** Compose the existing monitor only when all quota owner capabilities are available. */
export function startRoomQuotaMonitor(
  recovery: RoomV2QuotaRecovery | null,
  native?: RoomV2NativeRuntimeOptions,
  ticks?: AutomationInspectionTicks
): StudioQuotaRecoveryMonitor | null {
  if (
    !recovery ||
    !native?.quotaRecoverySettings ||
    !native.previewQuotaRecovery ||
    !native.recoverQuota ||
    !native.listPrivateQuotaCandidates ||
    !native.getQuotaHold
  ) {
    return null
  }
  const listPrivate = native.listPrivateQuotaCandidates
  const getHold = native.getQuotaHold
  const monitor = new StudioQuotaRecoveryMonitor({
    subscribeTick: ticks?.subscribeTick.bind(ticks),
    settings: native.quotaRecoverySettings,
    listCandidates: () => [...listPrivate(), ...recovery.automaticCandidates()],
    preview: native.previewQuotaRecovery,
    recover: native.recoverQuota,
    held: (identity) => !!getHold(identity),
    onRecovered: native.onQuotaRecovered ?? (() => {}),
    onFailure: native.onQuotaRecoveryFailure
  })
  monitor.start()
  return monitor
}
