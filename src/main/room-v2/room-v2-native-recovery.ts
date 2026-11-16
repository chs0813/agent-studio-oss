import { abandonRoomRecovery, type RoomRecoveryDecision } from './room-v2-abandon-recovery'
import type { NativeChatQuotaHold } from '../native-chat/native-chat-quota-store'
import type { NativeQuotaIdentity } from '../../shared/native-session-adapter-types'
import {
  reviewRoomNativeRecovery,
  roomNativeRecoveryTurnText,
  roomRecoveryCandidate,
  openRoomMemberRecoveryAttention,
  type RecoveryCandidate
} from './room-v2-native-recovery-review'
import { roomNativeRecoveryReference } from './room-v2-native-recovery-reference'
import type { RoomAgentNameResolver, RoomPeerNameResolver } from './room-v2-native-turn-text'
import type { RoomV2Event } from '../../shared/room-v2-types'
import type { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import { recordRoomRecoveryDiagnostic } from './room-v2-native-diagnostics'
import { commitNativeReply } from './room-v2-native-replies'
import { holdVerifiedRoomQuota } from './room-v2-native-quota-reopen'
import { roomDeliveryReason } from './room-v2-delivery-reason'
import { closeFailedRoomRecovery } from './room-v2-native-recovery-close'
import { closeOrphanRoomRecovery } from './room-v2-orphan-recovery'
import type { RoomV2NativeConversations } from './room-v2-native-conversations'
import type { RoomV2Repository } from './room-v2-repository'
import type { RoomV2RecoveryReview } from '../../shared/room-v2-api-types'
import { isDeepStrictEqual } from 'node:util'
import { readRoomHistoryRecovery } from './room-v2-native-history-recovery'
import type { AutomationInspectionTicks } from '../automations/automation-inspection-ticks'
import type { RoomV2NativeDelivery } from './room-v2-native-delivery'
import { startRoomRecoveryInspection } from './room-v2-unknown-inspection'
import { settleExitedRoomWake } from './room-v2-busy-wake-recovery'

export type RoomNativeRecoveryReview = RoomV2RecoveryReview

/** Recover the original wake; proven history absence queues one courtesy retry. */
export class RoomV2NativeRecovery {
  private stopInspection?: () => Promise<void>
  constructor(
    private readonly repository: RoomV2Repository,
    private readonly kernel: CollaborationKernelRepository,
    private readonly conversations: RoomV2NativeConversations,
    private readonly onReplyCommitted?: (reply: RoomV2Event) => void,
    private readonly describeAgent?: RoomAgentNameResolver,
    private readonly describePeers?: RoomPeerNameResolver,
    private readonly getQuotaHold?: (identity: NativeQuotaIdentity) => NativeChatQuotaHold | null
  ) {}

  startInspection(ticks: AutomationInspectionTicks, delivery: RoomV2NativeDelivery): void {
    this.stopInspection = startRoomRecoveryInspection(
      ticks,
      this.repository,
      this.conversations,
      this,
      delivery
    )
  }

  close = (): Promise<void> => this.stopInspection?.() ?? Promise.resolve()

  settleExitedBusyWake = (roomId: string, wakeId: string) =>
    settleExitedRoomWake(
      {
        repository: this.repository,
        kernel: this.kernel,
        conversations: this.conversations,
        recover: this.recover.bind(this)
      },
      roomId,
      wakeId
    )

  reference(roomId: string, attentionId: string) {
    const candidate = roomRecoveryCandidate(this.repository, this.kernel, roomId, attentionId, true)
    const attention = this.repository.getAttentionItem(roomId, attentionId)!
    const delivery =
      attention.source.kind === 'delivery'
        ? this.repository.getDeliveryById(attention.source.id)
        : null
    const { binding } = this.conversations
      .forEvent(candidate.event)
      .recoveryBinding(
        roomId,
        candidate.request.targetAgentId,
        delivery?.nativeSessionRef ??
          this.kernel.getWakeReceipt(candidate.request.wakeId)?.executionRef?.sessionId
      )
    return roomNativeRecoveryReference(roomId, attentionId, candidate, binding)
  }

  async review(roomId: string, attentionId: string): Promise<RoomNativeRecoveryReview> {
    const candidate = this.candidate(roomId, attentionId)
    return reviewRoomNativeRecovery(
      candidate,
      this.conversations
        .forEvent(candidate.event)
        .recoveryBinding(roomId, candidate.request.targetAgentId),
      this.describeAgent,
      this.describePeers,
      this.turnText(candidate)
    )
  }

  async recover(roomId: string, attentionId: string): Promise<RoomV2Event> {
    const candidate = this.candidate(roomId, attentionId)
    if (
      this.repository
        .listDeliveries(candidate.event.id)
        .find((item) => item.wakeId === candidate.request.wakeId)?.reason ===
      'room_operator_abandoned'
    ) {
      return this.abandon(roomId, attentionId)
    }
    const { binding, adapter } = this.conversations
      .forEvent(candidate.event)
      .recoveryBinding(roomId, candidate.request.targetAgentId)
    const savedBinding = this.repository.getConversationBinding(
      roomId,
      candidate.request.targetAgentId,
      candidate.event
    )
    const assertCurrent = () => {
      this.candidate(roomId, attentionId)
      if (
        !isDeepStrictEqual(
          savedBinding,
          this.repository.getConversationBinding(
            roomId,
            candidate.request.targetAgentId,
            candidate.event
          )
        )
      ) {
        throw new Error('room_recovery_binding_changed')
      }
      if (
        this.repository
          .listDeliveries(candidate.event.id)
          .find((item) => item.wakeId === candidate.request.wakeId)?.reason ===
        'room_operator_abandoned'
      ) {
        throw new Error('room_recovery_binding_changed')
      }
      if (
        !isDeepStrictEqual(
          binding,
          this.conversations
            .forEvent(candidate.event)
            .recoveryBinding(roomId, candidate.request.targetAgentId).binding
        )
      ) {
        throw new Error('room_recovery_binding_changed')
      }
    }
    const verified =
      (candidate.turnId &&
        (await adapter
          .verifyDurableTurn?.(binding, candidate.turnId, this.turnText(candidate))
          .catch(() => null))) ||
      (await readRoomHistoryRecovery({
        repository: this.repository,
        kernel: this.kernel,
        candidate,
        binding,
        adapter,
        attentionId,
        text: this.turnText(candidate),
        assertCurrent
      }))
    if (!verified) {
      // A turn whose process is proven gone has nothing left to wait for: release it without a
      // resend instead of asking the user to approve the abandonment (2026-11-09 backlog review).
      const state = await adapter
        .inspectExecutionState?.(binding, candidate.turnId)
        .catch(() => 'unverifiable' as const)
      const open = this.repository.getAttentionItem(roomId, attentionId)?.status === 'open'
      return state === 'exited' && open ? this.abandon(roomId, attentionId) : candidate.event
    }
    assertCurrent()
    const now = new Date().toISOString()
    if (verified!.terminalFailure) {
      const quota =
        roomDeliveryReason({ status: 'failed', reason: verified!.errorCode }).reasonCode ===
        'quota_exhausted'
      const identity = quota ? await adapter.getQuotaIdentity?.(binding) : null
      if (
        quota &&
        (await holdVerifiedRoomQuota({
          repository: this.repository,
          kernel: this.kernel,
          event: candidate.event,
          request: candidate.request,
          attentionId,
          identity,
          now,
          notExecuted: verified!.notExecuted,
          turnId: candidate.turnId,
          resetAt: identity ? this.getQuotaHold?.(identity)?.resetAt : undefined
        }))
      ) {
        recordRoomRecoveryDiagnostic(candidate.request, 'verified')
        return candidate.event
      }
      return closeFailedRoomRecovery(
        this.repository,
        this.kernel,
        roomId,
        attentionId,
        candidate,
        binding.sessionId,
        verified!.errorCode ?? 'native_session_failed',
        now
      )
    }
    let reply: RoomV2Event
    try {
      reply = commitNativeReply(
        this.repository,
        candidate.event,
        candidate.request,
        verified!.reply,
        candidate.turnId,
        now,
        true
      )
    } catch (error) {
      recordRoomRecoveryDiagnostic(candidate.request, 'failed', error)
      throw error
    }
    const attention = this.repository
      .listAttentionItems(roomId)
      .find((item) => item.id === attentionId)!
    this.repository.putAttentionItem({ ...attention, status: 'resolved', updatedAt: now })
    const current = this.kernel.getWakeReceipt(candidate.request.wakeId)!
    try {
      this.kernel.recordWakeReceipt({
        ...current,
        state: 'completed',
        executionRef: {
          ...(current.executionRef ?? {
            transport: 'native_session' as const,
            runtimeId: binding.sessionId
          }),
          sessionId: binding.sessionId,
          turnId: candidate.turnId
        },
        reason: 'room_exact_provider_receipt_recovered',
        updatedAt: now
      })
    } catch (error) {
      recordRoomRecoveryDiagnostic(candidate.request, 'failed', error)
      throw error
    }
    recordRoomRecoveryDiagnostic(candidate.request, 'completed')
    try {
      this.onReplyCommitted?.(reply)
    } catch (error) {
      recordRoomRecoveryDiagnostic(candidate.request, 'failed', error)
      console.error('[room-v2] recovered reply follow-up failed', {
        code: 'room_recovery_followup_failed'
      })
    }
    return reply
  }

  private turnText = (candidate: RecoveryCandidate): string =>
    roomNativeRecoveryTurnText(this.repository, candidate, this.describeAgent, this.describePeers)

  /** Explicit host decisions may discard uncertainty; known live execution stays fenced. */
  abandon(
    roomId: string,
    attentionId: string,
    decision?: RoomRecoveryDecision
  ): Promise<RoomV2Event> {
    const orphan =
      decision &&
      closeOrphanRoomRecovery(this.repository, this.kernel, roomId, attentionId, decision)
    if (orphan) {
      return Promise.resolve(orphan)
    }
    const candidate = () =>
      roomRecoveryCandidate(this.repository, this.kernel, roomId, attentionId, !!decision)
    const conversations = this.conversations.forEvent(candidate().event)
    return abandonRoomRecovery(
      { repository: this.repository, kernel: this.kernel, conversations, candidate },
      roomId,
      attentionId,
      decision
    )
  }

  /** Open recovery items of one member, oldest first. */
  openRecoveryAttention(roomId: string, agentId: string): string[] {
    return openRoomMemberRecoveryAttention(this.repository, this.kernel, roomId, agentId)
  }

  private candidate(roomId: string, attentionId: string): RecoveryCandidate {
    return roomRecoveryCandidate(this.repository, this.kernel, roomId, attentionId)
  }
}
