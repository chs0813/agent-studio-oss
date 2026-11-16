import type { RoomV2NativeConversationDependencies } from './room-v2-native-conversation-dependencies'
import type { RoomV2AgentToolBridge } from './room-v2-agent-tool-bridge'
import type { NativeQuotaIdentity } from '../../shared/native-session-adapter-types'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import type { NativeQuotaRecoveryPreview } from '../../shared/native-chat-message-queue'
import type { StudioRuntimeParameters } from '../../shared/studio-runtime-parameters'
import type { StudioQuotaRecoveryCandidate } from '../studio-ops/studio-quota-recovery-monitor'
import type { NativeChatQuotaHold } from '../native-chat/native-chat-quota-store'
import type { RoomNativeContextResolver } from './room-v2-native-context'
import type { NativeSessionAdapter } from '../../shared/native-session-adapter-types'
import type { InheritRoomSessionOptions } from './room-v2-session-option-inheritance'
import type { WorkflowRunRecord } from '../../shared/agent-studio/workflow-types'
import type { RoomV2AttentionItem } from '../../shared/room-v2-types'
import type { CollaborationWakeCoordinator } from '../collaboration-kernel/collaboration-wake-coordinator'
import type { RoomV2AgentCaller } from '../../shared/room-v2-agent-action-types'
import type { RoomModeDefaults } from '../../shared/room-v2-mode-defaults'

/** Room reads workflow attention; decisions stay with the workflow owner. */
export type RoomV2WorkflowBoundary = Readonly<{
  listWorkflowRuns: () => readonly WorkflowRunRecord[]
}>

export type RoomV2WorkflowIpcBoundary = Readonly<{
  listWorkflowAttention?: (roomId: string) => RoomV2AttentionItem[]
}>

import type { RoomWorkflowReviewRoundHandler } from './room-v2-workflow-review-tool'
import type { RoomWorkflowReviewDeliveryHandler } from './room-v2-workflow-review-delivery-tool'
import type { StudioOrganizationReader } from '../../shared/studio-organization-read'
import type { RoomOrganizationTaskOwner } from './room-v2-organization-task-tool'

export type RoomV2NativeRuntimeOptions = Readonly<{
  adapters: ReadonlyMap<string, NativeSessionAdapter>
  getQuotaHold?: (identity: NativeQuotaIdentity) => NativeChatQuotaHold | null
  previewQuotaRecovery?: (binding: NativeSessionBinding) => Promise<NativeQuotaRecoveryPreview>
  recoverQuota?: (
    binding: NativeSessionBinding,
    expectedItemIds: readonly string[],
    expectedIdentity: NativeQuotaIdentity,
    canRecover?: () => boolean
  ) => Promise<boolean>
  quotaRecoverySettings?: () => StudioRuntimeParameters | undefined
  listPrivateQuotaCandidates?: () => StudioQuotaRecoveryCandidate[]
  onQuotaRecovered?: (provider: string, count: number) => void
  onQuotaRecoveryFailure?: (provider: string) => void
  resolveContext: RoomNativeContextResolver
  /** Display name of a managed Agent, shown to the other Agent in Agent-to-Agent turns. */
  describeAgent?: (agentId: string) => string | null
  prepareContext?: (agentId: string) => void | Promise<void>
  sessionModel?: (agentId: string) => string | null
  inheritSessionOptions?: InheritRoomSessionOptions
  coordinator: CollaborationWakeCoordinator
  /** Supplied by an authenticated host tool bridge; never resolve identity from model arguments. */
  resolveAgentActionCaller?: (credential: unknown) => RoomV2AgentCaller | null
  enableAgentTools?: true
  reviewRound?: RoomWorkflowReviewRoundHandler
  /** Main-owned coordinator delivery writer; never resolved from model or renderer input. */
  reviewDelivery?: RoomWorkflowReviewDeliveryHandler
  organization?: StudioOrganizationReader
  organizationTasks?: () => RoomOrganizationTaskOwner
  /** Read-through of the process owner's workflow authority, when the host has one. */
  workflow?: RoomV2WorkflowBoundary
  /** General Room defaults from global settings, read each time they apply. */
  roomDefaults?: () => RoomModeDefaults
}>

export function roomNativeConversationDependencies(
  native: RoomV2NativeRuntimeOptions,
  bridge: RoomV2AgentToolBridge | null
): RoomV2NativeConversationDependencies {
  return {
    adapters: native.adapters,
    resolveContext: native.resolveContext,
    prepareContext: native.prepareContext,
    sessionModel: native.sessionModel,
    ...(native.inheritSessionOptions
      ? { inheritSessionOptions: native.inheritSessionOptions }
      : {}),
    ...(bridge
      ? { toolsForConversation: (roomId, agentId) => bridge.toolsForConversation(roomId, agentId) }
      : {})
  }
}

/** Room tool credentials first, then the host's own Agent action credentials. */
export function roomAgentActionCaller(
  native: RoomV2NativeRuntimeOptions,
  bridge: RoomV2AgentToolBridge | null
) {
  return (credential: unknown) =>
    bridge?.resolveCaller(credential) ?? native.resolveAgentActionCaller?.(credential) ?? null
}
