import { renewStudioSessionModel } from '../studio-staffing/studio-session-model-renewal'
import { startStudioTicketKnowledge } from '../studio-knowledge/studio-ticket-knowledge-start'
import type { StudioAgentCreationSource } from '../studio-workspaces/studio-agent-creation-owner'
import type { StudioFolderWorkspaceStore } from '../studio-workspaces/studio-folder-workspaces'
import { prepareStudioDepartmentWorkspace } from '../studio-workspaces/studio-department-workspace'
import { acquireNativeChatMessageQueue } from '../native-chat/native-chat-message-queue-runtime'
import {
  reportStudioQuotaRecovered,
  reportStudioQuotaRecoveryFailure
} from '../studio-ops/studio-quota-notification'
import type { RoomOrganizationTaskOwner } from '../room-v2/room-v2-organization-task-tool'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import type { ManagedAgentDirectorySnapshot } from '../../shared/managed-agent-directory-types'
import { createStudioOrganizationReader } from '../organization/studio-organization-reader'
import { composeStudioTickets } from '../studio-tickets/studio-ticket-composition'
import { composeStudioMessaging } from '../studio-messaging/studio-messaging-composition'
import { StudioDirectMessageHost } from '../studio-messaging/studio-direct-message-host'
import { resolveStudioRuntimeParameters } from '../../shared/studio-runtime-parameters'
import {
  managedAgentWorkspaceHost,
  type ManagedAgentWorkspaceSource
} from '../native-session/managed-agent-workspace-host'
import { nativeSessionAdapters } from '../ipc/native-chat-session-adapters'
import { ensureStudioAgentSession } from '../native-session/studio-agent-session-activation'
import { ensureRoomMemberSession } from './room-member-session-bootstrap'
import { readNativeSessionOwner } from '../native-session/native-session-owner'
import { CollaborationKernelRuntime } from '../collaboration-kernel/collaboration-kernel-runtime'
import { RoomV2RegistryContextResolver } from '../room-v2/room-v2-registry-context'
import { RoomV2Runtime } from '../room-v2/room-v2-runtime'
import { inheritPrivateSessionOptions } from '../room-v2/room-v2-session-option-inheritance'
import { privateSessionBinding } from '../studio-staffing/studio-model-tier-sessions'
import { composeStudioStaffing } from '../studio-staffing/studio-staffing-composition'
import type { RoomV2WorkflowBoundary } from '../room-v2/room-v2-runtime'
import type { RoomWorkflowReviewRoundHandler } from '../room-v2/room-v2-workflow-review-tool'
import type { RoomWorkflowReviewDeliveryHandler } from '../room-v2/room-v2-workflow-review-delivery-tool'

import { resolveRoomModeDefaults } from '../../shared/room-v2-mode-defaults'
import type { GlobalSettings } from '../../shared/global-settings-types'

export type ManagedAgentSource = Readonly<
  Partial<ManagedAgentWorkspaceSource> &
    Partial<StudioFolderWorkspaceStore> &
    Partial<StudioAgentCreationSource> & {
      getManagedAgentInstances(): ManagedAgentInstance[]
      getManagedAgentDirectory?(): ManagedAgentDirectorySnapshot
      onManagedAgentDirectoryChanged?(listener: () => void): () => void
      saveManagedAgentStructure?(value: unknown): ManagedAgentDirectorySnapshot
      saveManagedAgentProfile?(value: unknown): ManagedAgentDirectorySnapshot
      saveManagedAgentModelTiers?(value: unknown): ManagedAgentDirectorySnapshot
      createManagedAgentWithProfile?(value: unknown): ManagedAgentInstance
      updateManagedAgentInstance?(id: unknown, value: unknown): ManagedAgentInstance | null
      flushOrThrow?(): void
      getSettings?(): GlobalSettings
    }
>

/** Compose the durable kernel independently so headless native Workflow runs do not require a window. */
export function createStudioCollaborationKernel(
  userDataPath: string
): CollaborationKernelRuntime | null {
  try {
    return new CollaborationKernelRuntime(userDataPath)
  } catch {
    // Why: orchestration is additive; a local SQLite failure must not prevent
    // Orca's native terminal and window IPC from starting.
    console.error('[studio-orchestration] kernel unavailable')
    return null
  }
}

/**
 * Attach Room v2 to an already-owned kernel. It is composed separately from the
 * kernel so a window that appears after a headless serve process attaches Room
 * v2 to the *same* repository instead of replacing the kernel under it.
 */
export function createStudioRoomV2(
  userDataPath: string,
  store: ManagedAgentSource,
  collaborationKernel: CollaborationKernelRuntime,
  /**
   * Read-through of the process owner's workflow authority. Optional so a host that composes Room
   * v2 without one keeps the behaviour it had before Room consumed workflow runs at all.
   */
  workflow?: RoomV2WorkflowBoundary,
  reviewRound?: RoomWorkflowReviewRoundHandler,
  reviewDelivery?: RoomWorkflowReviewDeliveryHandler,
  organizationTasks?: () => RoomOrganizationTaskOwner
): RoomV2Runtime | null {
  const contextResolver = new RoomV2RegistryContextResolver({
    listAgents: () => store.getManagedAgentInstances(),
    isLocalWorkspace: (workspaceId) => managedAgentWorkspaceHost(workspaceId, store) === 'local',
    resolveNativeOwner: (binding: NativeSessionBinding) =>
      readNativeSessionOwner(nativeSessionAdapters.get(binding.agent), binding)
  })

  const organization = store.getManagedAgentDirectory
    ? createStudioOrganizationReader({
        getManagedAgentInstances: () => store.getManagedAgentInstances(),
        getManagedAgentDirectory: () => store.getManagedAgentDirectory!()
      })
    : null
  try {
    const runtime = new RoomV2Runtime(
      userDataPath,
      { messages: [], agents: store.getManagedAgentInstances() },
      collaborationKernel.repository,
      {
        adapters: nativeSessionAdapters,
        getQuotaHold: (identity) =>
          acquireNativeChatMessageQueue(nativeSessionAdapters).getQuotaHold(identity),
        previewQuotaRecovery: (binding) =>
          acquireNativeChatMessageQueue(nativeSessionAdapters).previewQuotaRecovery({
            hostKey: 'local',
            binding
          }),
        recoverQuota: (binding, expectedItemIds, expectedIdentity, canRecover) =>
          acquireNativeChatMessageQueue(nativeSessionAdapters).recoverQuota(
            { hostKey: 'local', binding },
            expectedItemIds,
            expectedIdentity,
            canRecover
          ),
        quotaRecoverySettings: () => store.getSettings?.()?.studioRuntimeParameters,
        listPrivateQuotaCandidates: () =>
          acquireNativeChatMessageQueue(nativeSessionAdapters).listQuotaRecoveryCandidates(),
        onQuotaRecovered: reportStudioQuotaRecovered,
        onQuotaRecoveryFailure: reportStudioQuotaRecoveryFailure,
        // Why: 原生工具桥是 Room A2A 的唯一宿主入口（设计文档 §13「Phase 4 动作执行合同」：
        // 既不启用它也不配置 resolveAgentActionCaller 时，executeAgentAction 恒拒绝）。
        // 2026-09-12 的安装版（d2fc5f470）以此装配真实验收过 Grok→Codex→Grok 跨 Agent 闭环。
        // 丢失点：2026-09-14 20:43 的上游快照合并 151c67fa5 —— 上游把 register-core-handlers.ts
        // 拆进子目录（e361da7fb，PR #16357）后，本行未进入新路径。可选字段缺省即关，
        // 无类型错误、无测试失败；随后两次「restore seams」提交（fb894ce5a / 70b4fb7e3）
        // 补回了其他接缝却漏了本行。回归守卫见 room-v2-production-composition.test.ts。
        enableAgentTools: true,
        ...(organization ? { organization } : {}),
        ...(reviewRound ? { reviewRound } : {}),
        ...(reviewDelivery ? { reviewDelivery } : {}),
        ...(organizationTasks ? { organizationTasks } : {}),
        resolveContext: (agentId, bound) => contextResolver.resolve(agentId, bound),
        sessionModel: (id) => runtime.tickets?.modelTiers?.modelFor(id) ?? null,
        roomDefaults: () => resolveRoomModeDefaults(store.getSettings?.()?.roomDefaults),
        describeAgent: (agentId) =>
          store.getManagedAgentInstances().find((agent) => agent.id === agentId)?.displayName ??
          null,
        inheritSessionOptions: async (agentId, roomBinding, adapter) => {
          const agent = store.getManagedAgentInstances().find((entry) => entry.id === agentId)
          const own = agent ? privateSessionBinding(agent) : null
          const inherited = own
            ? await inheritPrivateSessionOptions(adapter, own, roomBinding)
            : false
          const applied = await runtime.tickets?.modelTiers?.applyToBinding(
            agentId,
            roomBinding,
            adapter
          )
          return applied || inherited
        },
        prepareContext: (agentId) => {
          const agent = store.getManagedAgentInstances().find((entry) => entry.id === agentId)
          if (agent && managedAgentWorkspaceHost(agent.workspaceId, store) === 'local') {
            return prepareRoomMemberSession(agent, store, contextResolver).then(() =>
              nativeSessionAdapters.get(agent.system)?.prepareMetadata?.()
            )
          }
          return undefined
        },
        coordinator: collaborationKernel.wakeCoordinator,
        ...(workflow ? { workflow } : {})
      }
    )
    // Tickets travel through Room messages, so they share the Room's repository and delivery.
    const writeDirectory = store.saveManagedAgentStructure?.bind(store)
    const createAgent = store.createManagedAgentWithProfile?.bind(store)
    runtime.tickets = organization
      ? composeStudioTickets(
          runtime,
          collaborationKernel.repository,
          organization,
          store.getManagedAgentDirectory && writeDirectory && createAgent
            ? {
                directory: () => store.getManagedAgentDirectory!(),
                saveStructure: writeDirectory,
                prepareDepartment: (id, callerId) =>
                  prepareStudioDepartmentWorkspace(store, id, callerId),
                createAgent: (value) => {
                  if (!runtime.createAgentWithWorkspace) {
                    throw new Error('studio_agent_workspace_creation_unavailable')
                  }
                  return runtime.createAgentWithWorkspace(value)
                },
                activateAgent: async (agentId) => {
                  await ensureStudioAgentSession(agentId, store, nativeSessionAdapters)
                },
                agents: () => store.getManagedAgentInstances()
              }
            : null,
          store.onManagedAgentDirectoryChanged?.bind(store)
        )
      : null
    if (runtime.tickets && store.getManagedAgentDirectory) {
      composeStudioStaffing(
        runtime.tickets,
        collaborationKernel.repository.tickets,
        runtime.repository,
        {
          getManagedAgentInstances: () => store.getManagedAgentInstances(),
          getManagedAgentDirectory: () => store.getManagedAgentDirectory!(),
          ...(store.saveManagedAgentProfile
            ? { saveManagedAgentProfile: store.saveManagedAgentProfile.bind(store) }
            : {}),
          ...(store.saveManagedAgentModelTiers
            ? { saveManagedAgentModelTiers: store.saveManagedAgentModelTiers.bind(store) }
            : {}),
          ...(store.onManagedAgentDirectoryChanged
            ? { onManagedAgentDirectoryChanged: store.onManagedAgentDirectoryChanged.bind(store) }
            : {})
        },
        (system) => nativeSessionAdapters.get(system),
        (agentId) => {
          const agent = store.getManagedAgentInstances().find((entry) => entry.id === agentId)
          return !!agent && managedAgentWorkspaceHost(agent.workspaceId, store) === 'local'
        },
        (binding, model) =>
          renewStudioSessionModel(runtime, store, nativeSessionAdapters, binding, model)
      )
    }
    if (runtime.tickets) {
      startStudioTicketKnowledge(
        collaborationKernel.repository.tickets,
        runtime.repository.runtimeEvents,
        userDataPath
      )
    }
    if (organization && runtime.tickets) {
      const privateQueue = acquireNativeChatMessageQueue(nativeSessionAdapters)
      runtime.tickets.cleanups.push(
        privateQueue.subscribeAll((snapshot) => {
          if (
            snapshot.items.length &&
            snapshot.items.every((item) =>
              ['completed', 'failed', 'cancelled'].includes(item.status)
            )
          ) {
            runtime.tickets?.modelTiers?.onIdle(snapshot.binding)
          }
        })
      )
      composeStudioMessaging(
        runtime,
        runtime.tickets,
        collaborationKernel.repository.tickets,
        organization,
        () => store.getManagedAgentInstances(),
        {
          store: collaborationKernel.repository.directMessages,
          queue: privateQueue,
          host: new StudioDirectMessageHost({
            store,
            queue: privateQueue,
            adapters: nativeSessionAdapters
          }),
          limit: () =>
            resolveStudioRuntimeParameters(store.getSettings?.().studioRuntimeParameters)
              .directMessageHourlyLimit
        },
        () => store.getSettings?.().studioRuntimeParameters,
        store,
        organizationTasks
      )
    }
    return runtime
  } catch {
    // Why: Room v2 has its own readiness status, but construction can still
    // fail before that boundary (for example, an invalid data root).
    console.error('[studio-orchestration] Room v2 unavailable')
    return null
  }
}

/** A Room wake must not start from an Agent whose native session the Room cannot prove. */
async function prepareRoomMemberSession(
  agent: ManagedAgentInstance,
  store: ManagedAgentSource,
  contextResolver: RoomV2RegistryContextResolver
): Promise<void> {
  const { updateManagedAgentInstance, flushOrThrow } = store
  if (!updateManagedAgentInstance || !flushOrThrow) {
    return
  }
  await ensureRoomMemberSession(agent, {
    createSession: (member) =>
      ensureStudioAgentSession(member.id, store, nativeSessionAdapters).then((binding) => ({
        ok: true,
        sessionId: binding.sessionId
      })),
    adapter: (system) => nativeSessionAdapters.get(system),
    ready: (agentId) => contextResolver.resolve(agentId) !== null
  })
}
