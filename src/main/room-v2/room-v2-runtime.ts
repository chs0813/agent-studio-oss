import { nativeRecovery, operatorGrants } from './room-v2-runtime-owners'
import { startRoomBriefAutomation, type RoomV2BriefAutomation } from './room-v2-brief-automation'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import { AutomationInspectionTicks } from '../automations/automation-inspection-ticks'
import {
  roomAgentActionCaller,
  roomNativeConversationDependencies
} from './room-v2-runtime-options'
import { join } from 'node:path'

import type { RoomV2RuntimeStatus } from '../../shared/room-v2-api-types'
import type { WakeReceipt } from '../../shared/agent-studio/collaboration-kernel-types'
import type { RoomV2AttentionItem } from '../../shared/room-v2-types'
import { importInitialRoomLegacy, type LegacyRoomSource } from './room-v2-legacy-importer'
import { RoomV2Repository } from './room-v2-repository'
import type { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import { reconcileRoomNativeWakes } from './room-v2-restart-recovery'
import { repairRoomDeliveryAttention } from './room-v2-delivery-attention'
import { RoomV2NativeConversations } from './room-v2-native-conversations'
import { checkRoomMemberDeliverable } from './room-v2-member-deliverable'
import { RoomV2NativeDelivery } from './room-v2-native-delivery'
import { RoomV2NativeRecovery } from './room-v2-native-recovery'
import { RoomV2QuotaRecovery, startRoomQuotaMonitor } from './room-v2-quota-recovery'
import type { StudioQuotaRecoveryMonitor } from '../studio-ops/studio-quota-recovery-monitor'
import { RoomV2AgentActions } from './room-v2-agent-actions'
import type { RoomV2DiscussionRounds } from './room-v2-discussion-rounds'
import { composeRoomConversationFlow } from './room-v2-conversation-flow'
import { stopRoomConversation } from './room-v2-room-stop'
import { renewRoomMemberConversation } from './room-v2-member-renewal'
import { ROOM_MODE_DEFAULTS } from '../../shared/room-v2-mode-defaults'
import type { StudioTicketService } from '../studio-tickets/studio-ticket-service'
import { RoomV2AgentToolBridge } from './room-v2-agent-tool-bridge'
import { studioRoomPermissionReader } from '../studio-messaging/studio-tool-permissions'
import { RoomV2OperatorGrants } from './room-v2-operator-grants'
import { readRoomWorkflowAttention } from './room-v2-native-workflow-attention'
import { closeStudioApprovals } from '../studio-messaging/studio-approval-runtime'

import type { RoomV2NativeRuntimeOptions, RoomV2WorkflowBoundary } from './room-v2-runtime-options'

export type {
  RoomV2NativeRuntimeOptions,
  RoomV2WorkflowBoundary,
  RoomV2WorkflowIpcBoundary
} from './room-v2-runtime-options'

/**
 * Owns the Room v2 fact store lifecycle. It imports legacy JSON as read-only
 * input and, when native delivery is explicitly configured, delegates
 * addressed delivery to the existing native session adapters. It never writes
 * back to the legacy Store.
 */
export class RoomV2Runtime {
  createAgentWithWorkspace?: (value: unknown) => Promise<ManagedAgentInstance>
  private briefAutomation: RoomV2BriefAutomation | null = null
  private store: RoomV2Repository | null = null
  private delivery: RoomV2NativeDelivery | null = null
  private conversations: RoomV2NativeConversations | null = null
  private recovery: RoomV2NativeRecovery | null = null
  private quotaRecovery: RoomV2QuotaRecovery | null = null
  private quotaMonitor: StudioQuotaRecoveryMonitor | null = null
  private agentActions: RoomV2AgentActions | null = null
  private agentToolBridge: RoomV2AgentToolBridge | null = null
  private operatorGrants: RoomV2OperatorGrants | null = null
  discussion: RoomV2DiscussionRounds | null = null
  /** Department tickets; the host composes them when the organization is readable. */
  tickets: StudioTicketService | null = null
  readonly automationTicks = new AutomationInspectionTicks()
  private readonly workflow: RoomV2WorkflowBoundary | null
  private closePromise: Promise<void> | null = null
  private readonly status: RoomV2RuntimeStatus

  constructor(
    userDataPath: string,
    legacy: LegacyRoomSource,
    private readonly kernel?: CollaborationKernelRepository,
    native?: RoomV2NativeRuntimeOptions
  ) {
    let initializing = 'room_v2_storage_unavailable'
    this.workflow = native?.workflow ?? null
    try {
      this.store = new RoomV2Repository(join(userDataPath, 'room-v2.sqlite'))
      initializing = 'room_v2_legacy_import_failed'
      const receipt = importInitialRoomLegacy(this.repository, legacy)
      initializing = 'room_v2_recovery_failed'
      const now = new Date().toISOString()
      this.repository.holdInterruptedCreations(now)
      if (kernel) {
        const roomDefaults = native?.roomDefaults ?? (() => ROOM_MODE_DEFAULTS)
        this.operatorGrants = new RoomV2OperatorGrants(
          this.repository,
          kernel,
          undefined,
          roomDefaults
        )
        reconcileRoomNativeWakes(this.repository, kernel, now)
        if (native) {
          if (native.enableAgentTools) {
            this.agentToolBridge = new RoomV2AgentToolBridge({
              repository: this.repository,
              kernel,
              delivery: () => this.delivery!,
              actions: () => this.agentActions!,
              reviewRound: native.reviewRound,
              reviewDelivery: native.reviewDelivery,
              organization: native.organization,
              organizationTasks: native.organizationTasks,
              tickets: () => this.tickets
            })
          }
          const bridge = this.agentToolBridge
          const conversations = new RoomV2NativeConversations(
            this.repository,
            roomNativeConversationDependencies(native, bridge)
          )
          this.conversations = conversations
          const flow = composeRoomConversationFlow({
            repository: this.repository,
            kernel,
            describeAgent: native.describeAgent,
            defaults: roomDefaults,
            organization: native.organization,
            delivery: () => this.delivery!,
            acceptAnswer: (event) => this.agentActions?.acceptNativeReply(event),
            issueGrant: (input) => this.issueOperatorGrant(input)
          })
          const { replyCommitted, describePeers } = flow
          this.discussion = flow.discussion
          this.recovery = new RoomV2NativeRecovery(
            this.repository,
            kernel,
            conversations,
            replyCommitted,
            native.describeAgent,
            describePeers,
            native.getQuotaHold
          )
          this.delivery = new RoomV2NativeDelivery({
            settleExitedBusyWake: this.recovery.settleExitedBusyWake,
            subscribeTick: this.automationTicks.subscribeTick.bind(this.automationTicks),
            getQuotaHold: native.getQuotaHold,
            repository: this.repository,
            kernel,
            coordinator: native.coordinator,
            conversations,
            ...(native.describeAgent ? { describeAgent: native.describeAgent } : {}),
            ...(describePeers ? { describePeers } : {}),
            onReplyCommitted: replyCommitted,
            capturePermissions: studioRoomPermissionReader(native.organization),
            ...(bridge || native.resolveAgentActionCaller
              ? {
                  authorizeAgentEvent: (event) => this.agentActions!.authority.event(event),
                  onConversationIdle: (binding) => {
                    this.tickets?.modelTiers?.onIdle(binding)
                    this.agentActions?.onConversationIdle()
                    flow.onConversationIdle()
                  }
                }
              : {})
          })
          this.recovery.startInspection(this.automationTicks, this.delivery)
          this.quotaRecovery = new RoomV2QuotaRecovery(
            this.repository,
            conversations,
            this.delivery,
            native
          )
          if (bridge || native.resolveAgentActionCaller) {
            this.agentActions = new RoomV2AgentActions({
              repository: this.repository,
              kernel,
              resolveCaller: roomAgentActionCaller(native, bridge),
              deliver: (event, authorizeEffect) => this.delivery!.deliver(event, authorizeEffect)
            })
          }
        }
      }
      if (native) {
        this.briefAutomation = startRoomBriefAutomation(
          this.repository,
          native,
          () => this.tickets,
          this.automationTicks,
          this.kernel
        )
      }
      this.status = { ready: true, legacyImport: receipt, errorCode: null }
      this.quotaMonitor = startRoomQuotaMonitor(this.quotaRecovery, native, this.automationTicks)
      console.info('[room-v2] ready', {
        replayed: receipt.replayed,
        rooms: receipt.roomCount,
        members: receipt.memberCount,
        events: receipt.eventCount,
        deliveries: receipt.deliveryCount
      })
    } catch (error) {
      // Why: Zod/SQLite errors can embed source values. Runtime status and logs
      // expose only a stable reason code, never legacy message bodies or refs.
      void error
      const errorCode = initializing
      this.status = { ready: false, legacyImport: null, errorCode }
      console.error('[room-v2] initialization failed', { errorCode })
    }
  }

  get repository(): RoomV2Repository {
    if (!this.store) {
      throw new Error('room_v2_unavailable')
    }
    return this.store
  }

  getStatus(): RoomV2RuntimeStatus {
    return this.store ? structuredClone(this.status) : { ...this.status, ready: false }
  }

  repairDeliveryAttention(roomId: string): void {
    if (this.kernel) {
      repairRoomDeliveryAttention(this.repository, this.kernel, roomId)
    }
  }

  reviewParticipant(roomId: string, agentId: string) {
    if (!this.conversations || !this.getStatus().ready) {
      throw new Error('workflow_review_room_binding_unavailable')
    }
    return this.conversations.reviewParticipant(roomId, agentId)
  }

  checkMemberDeliverable = (roomId: string, agentId: string) =>
    checkRoomMemberDeliverable(this.conversations, this.delivery, roomId, agentId)

  hasActiveDelivery = (roomId: string, agentId: string): boolean =>
    this.delivery?.hasActiveDelivery(roomId, agentId) ?? false

  deliver(input: unknown, targetAgentId?: string): Promise<WakeReceipt> {
    if (!this.delivery) {
      return Promise.reject(new Error('room_native_delivery_unavailable'))
    }
    const delivery = this.delivery.deliver(input, undefined, targetAgentId)
    this.discussion?.afterDelivery(input, delivery)
    return delivery
  }

  /**
   * The Room's Stop button: no further rounds or @ follow-ups. Members already replying finish
   * what they are saying; cutting them off mid-sentence would only leave half an answer.
   */
  stopRoom(roomId: string): void {
    stopRoomConversation(this.repository, roomId, new Date())
  }

  /** 「換新會話」: the member's next message in this Room opens a new native session. */
  renewMemberConversation(roomId: string, agentId: string): void {
    renewRoomMemberConversation(this.repository, {
      roomId,
      agentId,
      delivering: this.hasActiveDelivery(roomId, agentId),
      now: new Date()
    })
  }

  reviewNativeRecovery = async (roomId: string, attentionId: string) =>
    this.requireNativeRecovery().review(roomId, attentionId)

  nativeRecoveryReference = (roomId: string, attentionId: string) =>
    this.requireNativeRecovery().reference(roomId, attentionId)

  previewQuotaRecovery(roomId: string, attentionId: string) {
    if (!this.quotaRecovery) {
      return Promise.reject(new Error('room_quota_recovery_unavailable'))
    }
    return this.quotaRecovery.preview(roomId, attentionId)
  }

  resumeQuotaDelivery(roomId: string, attentionId: string, expectedItemIds: readonly string[]) {
    if (!this.quotaRecovery) {
      return Promise.reject(new Error('room_quota_recovery_unavailable'))
    }
    return this.quotaRecovery.resume(roomId, attentionId, expectedItemIds)
  }

  recoverNativeReply = async (roomId: string, attentionId: string) =>
    this.requireNativeRecovery().recover(roomId, attentionId)

  abandonNativeDelivery = async (...args: Parameters<RoomV2NativeRecovery['abandon']>) =>
    this.requireNativeRecovery().abandon(...args)

  private requireNativeRecovery = (): RoomV2NativeRecovery => nativeRecovery(this.recovery)

  executeAgentAction(credential: unknown, input: unknown) {
    if (!this.agentActions) {
      return Promise.reject(new Error('room_agent_action_transport_unavailable'))
    }
    return this.agentActions.execute(credential, input)
  }

  listOperatorGrants = (roomId: string) => this.requireOperatorGrants().list(roomId)

  issueOperatorGrant = (input: unknown) => this.requireOperatorGrants().issue(input)

  revokeOperatorGrant = (input: unknown) => this.requireOperatorGrants().revoke(input)

  syncDiscussionGrants(roomId: string, previousPolicy?: string): void {
    this.requireOperatorGrants().syncDiscussion(roomId, previousPolicy)
  }

  revokeOperatorGrantsForMember(roomId: string, agentId: string): void {
    this.requireOperatorGrants().revokeForMember(roomId, agentId)
  }

  listWorkflowAttention(roomId: string): RoomV2AttentionItem[] {
    return readRoomWorkflowAttention(roomId, this.store, this.workflow)
  }

  private requireOperatorGrants = (): RoomV2OperatorGrants => operatorGrants(this.operatorGrants)

  close(): Promise<void> {
    if (this.closePromise) {
      return this.closePromise
    }
    const delivery = this.delivery
    const store = this.store
    const briefs = this.briefAutomation?.close()
    this.tickets?.close()
    const inspection = this.recovery?.close()
    const monitoring = this.quotaMonitor?.close()
    this.quotaMonitor = null
    this.agentToolBridge?.close()
    this.agentActions?.close()
    if (this.store) {
      closeStudioApprovals(this.store)
    }
    this.operatorGrants = null
    this.delivery = null
    this.conversations = null
    this.quotaRecovery = null
    this.store = null
    this.closePromise = delivery
      ? Promise.all([delivery.close(), monitoring, inspection, briefs]).then(() => store?.close())
      : Promise.all([inspection, briefs]).then(() => store?.close())
    return this.closePromise
  }
}
