import type { AgentChatDestination } from '../../../../shared/ui-chrome-types'
import { toast } from 'sonner'
import { isNativeChatSupportedAgent } from '@/lib/native-chat-supported-agent'
import { translate } from '@/i18n/i18n'
import { isDurableOpenClawGatewaySessionKey } from '../../../../shared/openclaw-gateway-session'
import { getRuntimeEnvironmentIdForWorktree } from '@/lib/worktree-runtime-owner'
import { getConnectionIdFromState } from '@/lib/connection-context'
import { isWebRuntimeSessionActive } from '@/runtime/web-runtime-session'
import { AGENT_SESSION_SYSTEM_LABELS } from './agent-session-systems'
import {
  activateAgentChatSurface,
  resolveUnifiedTerminalTabId
} from './agent-session-directory-helpers'
import { updateManagedAgentInstance, type ManagedAgentInstance } from './managed-agent-registry'
import {
  isManagedAgentWorktreeAvailable,
  registeredManagedAgentWorkspaces,
  resolveManagedAgentOpenWorktree
} from './managed-agent-open-worktree'
import { resolveManagedNativeChatStartupCwd } from './managed-agent-native-chat-tab'
import { bindingManagedAgentId } from './managed-agent-binding-identity'
import { useAppStore } from '@/store'
import { openManagedAgentStandalone } from './managed-agent-open-standalone'
import {
  enableNativeChatIfNeeded,
  launchManagedAgent,
  resolveReusableManagedAgentTab
} from './managed-agent-launch'

export { managedAgentLaunchArgs, resolveReusableManagedAgentTab } from './managed-agent-launch'

async function focusManagedTab(
  instance: ManagedAgentInstance,
  worktreeId: string,
  tabId: string,
  destination?: AgentChatDestination
): Promise<void> {
  const current = useAppStore.getState()
  current.bindTerminalTabAgent({
    tabId,
    agent: instance.system,
    ...bindingManagedAgentId(instance),
    ...(instance.providerSession ? { providerSession: instance.providerSession } : {})
  })
  current.updateTabTitle(tabId, instance.displayName)
  await activateAgentChatSurface(current, {
    worktreeId,
    tabId,
    ...(destination ? { destination } : {})
  })
}

function canCreateLocalManagedSession(instance: ManagedAgentInstance, worktreeId: string): boolean {
  if (
    !isNativeChatSupportedAgent(instance.system) ||
    typeof window === 'undefined' ||
    !window.api?.nativeChat
  ) {
    return false
  }
  const state = useAppStore.getState()
  const connectionId = getConnectionIdFromState(state, worktreeId)
  return (
    connectionId === null &&
    !isWebRuntimeSessionActive(getRuntimeEnvironmentIdForWorktree(state, worktreeId))
  )
}

export async function ensureManagedAgentCreatedSession(
  instance: ManagedAgentInstance,
  worktreeId: string,
  tabId?: string
): Promise<{ instance: ManagedAgentInstance; createFailed: boolean }> {
  if (!canCreateLocalManagedSession(instance, worktreeId)) {
    return { instance, createFailed: false }
  }
  const existingKey = instance.providerSession?.id
  // Naming an original Agent must never create or finalize a replacement provider session.
  if (instance.nativeGroupKey && existingKey) {
    return { instance, createFailed: false }
  }
  // Claude is still asked: main replaces a bound session whose transcript is gone.
  if (
    existingKey &&
    instance.system !== 'workbuddy' &&
    instance.system !== 'claude' &&
    (instance.system !== 'openclaw' || isDurableOpenClawGatewaySessionKey(existingKey)) &&
    (instance.system !== 'codex' || instance.providerSessionLifecycle === 'durable')
  ) {
    return { instance, createFailed: false }
  }
  const current = useAppStore.getState()
  const cwd = resolveManagedNativeChatStartupCwd({
    workspacePath: instance.workspacePath,
    worktreePath: registeredManagedAgentWorkspaces({
      worktrees: current.allWorktrees(),
      folderWorkspaces: current.folderWorkspaces
    }).find((entry) => entry.id === worktreeId)?.path,
    defaultWorkspacePath: current.settings?.workspaceDir
  })
  const created = await window.api.nativeChat.createSession({
    agent: instance.system,
    managedAgentId: instance.id,
    workspaceId: worktreeId,
    ...(instance.system === 'openclaw' && instance.openClawAgentId
      ? { agentInstanceId: instance.openClawAgentId }
      : {}),
    ...(cwd ? { cwd } : {})
  })
  if (!created.ok) {
    toast.error(
      created.error ||
        translate('auto.components.sessions.managedAgent.createFailed', '无法创建智能体会话')
    )
    return { instance, createFailed: true }
  }
  if (created.sessionId === existingKey) {
    return { instance, createFailed: false }
  }
  const instances = await updateManagedAgentInstance(instance.id, {
    ...(tabId ? { tabId } : {}),
    lastOpenedAt: new Date().toISOString(),
    providerSession: created.providerSession
  })
  return {
    instance: instances.find((entry) => entry.id === instance.id) ?? {
      ...instance,
      ...(tabId ? { tabId } : {}),
      providerSession: created.providerSession
    },
    createFailed: false
  }
}

async function setNativeChatView(
  instance: ManagedAgentInstance,
  worktreeId: string,
  tabId: string
) {
  if (!isNativeChatSupportedAgent(instance.system)) {
    return
  }
  const current = useAppStore.getState()
  await enableNativeChatIfNeeded(instance, current)
  const unifiedTabId = resolveUnifiedTerminalTabId(useAppStore.getState(), { worktreeId, tabId })
  if (unifiedTabId) {
    useAppStore.getState().setTabViewMode(unifiedTabId, 'chat')
  }
}

export async function openManagedAgent(
  instance: ManagedAgentInstance,
  destination?: AgentChatDestination
): Promise<void> {
  const state = useAppStore.getState()
  const worktrees = registeredManagedAgentWorkspaces({
    worktrees: state.allWorktrees(),
    folderWorkspaces: state.folderWorkspaces
  })
  if (
    instance.nativeGroupKey &&
    !isManagedAgentWorktreeAvailable(instance.workspaceId, worktrees)
  ) {
    toast.error(
      translate(
        'agentStudio.workflow.workspaceUnavailable',
        'Target workspace was deleted or is currently unreachable'
      )
    )
    return
  }
  const targetWorktreeId = resolveManagedAgentOpenWorktree(
    instance.workspaceId,
    state.activeWorktreeId,
    worktrees
  )
  const existing = Object.entries(state.tabsByWorktree)
    .flatMap(([worktreeId, tabs]) => tabs.map((tab) => ({ worktreeId, tab })))
    .find(
      (entry) =>
        isManagedAgentWorktreeAvailable(entry.worktreeId, worktrees) &&
        (entry.tab.managedAgentId === instance.id ||
          (instance.tabId !== null && entry.tab.id === instance.tabId) ||
          (Boolean(instance.nativeGroupKey) &&
            entry.worktreeId === targetWorktreeId &&
            entry.tab.launchAgent === instance.system &&
            entry.tab.initialProviderSession?.id === instance.providerSession?.id))
    )

  const reusableExisting = await resolveReusableManagedAgentTab(existing, instance.system)
  if (reusableExisting) {
    const { instance: bound, createFailed } = await ensureManagedAgentCreatedSession(
      instance,
      reusableExisting.worktreeId,
      reusableExisting.tab.id
    )
    await focusManagedTab(bound, reusableExisting.worktreeId, reusableExisting.tab.id, destination)
    await setNativeChatView(bound, reusableExisting.worktreeId, reusableExisting.tab.id)
    await updateManagedAgentInstance(bound.id, { lastOpenedAt: new Date().toISOString() })
    if (!createFailed) {
      toast.success(
        translate(
          'auto.components.sessions.managedAgent.opened',
          "Opened the Agent's central chat area"
        )
      )
    }
    return
  }

  if (state.activeWorktreeId !== targetWorktreeId) {
    state.setActiveWorktree(targetWorktreeId)
  }

  // A local provider-run chat needs no terminal tab: it opens on the sessions page directly.
  if (canCreateLocalManagedSession(instance, targetWorktreeId)) {
    const { instance: bound, createFailed } = await ensureManagedAgentCreatedSession(
      instance,
      targetWorktreeId
    )
    if (!createFailed && bound.providerSession) {
      await openManagedAgentStandalone(
        { ...bound, providerSession: bound.providerSession },
        targetWorktreeId,
        destination
      )
    }
    return
  }

  const launch = await launchManagedAgent(instance, targetWorktreeId)
  if (!launch?.tabId) {
    toast.error(
      translate(
        'auto.components.sessions.managedAgent.launchFailed',
        'Unable to create the Agent process: the current runtime did not return a Terminal tab'
      )
    )
    return
  }

  const { instance: bound, createFailed } = await ensureManagedAgentCreatedSession(
    { ...instance, tabId: launch.tabId },
    targetWorktreeId,
    launch.tabId
  )
  await updateManagedAgentInstance(bound.id, {
    tabId: launch.tabId,
    lastOpenedAt: new Date().toISOString(),
    ...(bound.providerSession ? { providerSession: bound.providerSession } : {})
  })
  await focusManagedTab(bound, targetWorktreeId, launch.tabId, destination)
  await setNativeChatView(bound, targetWorktreeId, launch.tabId)
  if (existing && existing.tab.id !== launch.tabId) {
    useAppStore.getState().closeTab(existing.tab.id, {
      recordInteraction: false,
      reason: 'cleanup'
    })
  }
  if (!createFailed) {
    toast.success(
      translate(
        'auto.components.sessions.managedAgent.created',
        'Created and opened Agent {{value0}}',
        {
          value0: AGENT_SESSION_SYSTEM_LABELS[instance.system]
        }
      )
    )
  }
}
