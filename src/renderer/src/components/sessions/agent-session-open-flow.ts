import { toast } from 'sonner'
import { useAppStore } from '@/store'
import { translate } from '@/i18n/i18n'
import { isNativeChatSupportedAgent } from '@/lib/native-chat-supported-agent'
import { buildAiVaultResumeStartupForWorktree } from '@/lib/ai-vault-resume-command'
import { launchAiVaultSessionInNewTab } from '@/lib/launch-ai-vault-session'
import { isNativeChatSendSupportedAgent } from '../../../../shared/native-chat-agent-support'
import { FLOATING_TERMINAL_WORKTREE_ID } from '../../../../shared/constants'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host'
import {
  discoveredOpenClawAgentId,
  isOpenClawGatewayEntry,
  resolveRuntimeNativeChatAgent,
  type AgentInstanceEntry
} from './agent-instance-projection'
import type { UnifiedSessionEntry } from './types'
import type { ManagedAgentInstance } from './managed-agent-registry'
import { upsertManagedAgentInstance } from './managed-agent-registry'
import { resolveAgentHistoryWorktreeId } from './agent-session-history-target'
import { openAgentChatSession } from './agent-chat-session'
import { focusProjectedAgent } from './agent-session-focus'
import {
  activateAgentChatSurface,
  bindAgentToTerminalTab,
  closeDuplicateAgentTabs,
  focusExistingAgentTab,
  resolveUnifiedTerminalTabId
} from './agent-session-directory-helpers'

type Selection = {
  selectAgent: (id: string) => void
  selectSession: (id: string) => void
}

export async function openNativeAgentHistory(
  agent: AgentInstanceEntry,
  history: UnifiedSessionEntry,
  selection: Selection
): Promise<boolean> {
  const resume = history.resume
  const gatewayKey = !resume && isOpenClawGatewayEntry(history)
  const providerAgent =
    resume?.agent ?? (gatewayKey ? 'openclaw' : resolveRuntimeNativeChatAgent(history))
  if (!providerAgent || !isNativeChatSendSupportedAgent(providerAgent)) {
    return false
  }
  const executionHostId =
    resume?.executionHostId ?? history.executionHostId ?? LOCAL_EXECUTION_HOST_ID
  if (executionHostId !== LOCAL_EXECUTION_HOST_ID) {
    toast.error(
      translate(
        'agentStudio.directory.remoteHistoryUnsupported',
        'This historical Agent belongs to a remote runtime; the current local Mac entry point will not mistakenly take it over'
      )
    )
    return true
  }
  const store = useAppStore.getState()
  const sessionId = resume?.sessionId ?? history.sessionId
  const cwd = resume?.cwd ?? history.cwd
  const transcriptPath = resume?.filePath
  const worktreeId =
    resolveAgentHistoryWorktreeId({
      cwd,
      executionHostId,
      worktrees: store.allWorktrees?.() ?? []
    }) ?? FLOATING_TERMINAL_WORKTREE_ID
  if (store.settings?.experimentalNativeChat !== true) {
    await store.updateSettings({ experimentalNativeChat: true })
  }
  // A history chat opens on the sessions page directly; no terminal tab or shell is created.
  const opened = await openAgentChatSession({
    // The private-chat page: a member's Room session must not replace its private chat.
    roomSession: 'private',
    agent: providerAgent,
    worktreeId,
    providerSession: {
      key: 'session_id',
      id: sessionId,
      ...(transcriptPath ? { transcriptPath } : {})
    },
    // Why: a named original thread must carry its Agent id, or its model, thinking level and
    // permission settings are not found and the session runs on whatever it started with.
    ...(agent.managed && agent.managed.system === providerAgent
      ? { managedAgentId: agent.managed.id }
      : {}),
    cwd
  })
  if (opened) {
    selection.selectAgent(agent.id)
    const current = useAppStore.getState()
    const sessionId = current.agentChatSession?.initialProviderSession?.id
    if (current.activeProjectExtension === 'agent-chats' && sessionId) {
      selection.selectSession(sessionId)
    }
  }
  return true
}

export async function openAgentSession(
  agent: AgentInstanceEntry,
  options: {
    selectAgent: (id: string) => void
    openManaged: (instance: ManagedAgentInstance) => Promise<void>
    openNativeHistory: (agent: AgentInstanceEntry, history: UnifiedSessionEntry) => Promise<boolean>
    launchingAgentIds: Set<string>
  }
): Promise<void> {
  const discoveredOpenClawId = discoveredOpenClawAgentId(agent)
  if (!agent.canOpen && !discoveredOpenClawId) {
    return
  }
  options.selectAgent(agent.id)
  if (
    agent.managed?.nativeGroupKey &&
    agent.historyEntry &&
    (await options.openNativeHistory(agent, agent.historyEntry))
  ) {
    return
  }
  if (agent.managed) {
    await options.openManaged(agent.managed)
    return
  }
  if (await focusProjectedAgent(agent)) {
    return
  }
  if (discoveredOpenClawId && !agent.historyEntry) {
    if (options.launchingAgentIds.has(agent.id)) {
      return
    }
    options.launchingAgentIds.add(agent.id)
    try {
      const createdAt = new Date().toISOString()
      const instance: ManagedAgentInstance = {
        id: `managed-agent-${crypto.randomUUID()}`,
        system: 'openclaw',
        displayName: agent.title,
        openClawAgentId: discoveredOpenClawId,
        workspaceId: FLOATING_TERMINAL_WORKTREE_ID,
        workspacePath: agent.cwd,
        createdAt,
        lastOpenedAt: null,
        tabId: null
      }
      await upsertManagedAgentInstance(instance)
      await options.openManaged(instance)
    } finally {
      options.launchingAgentIds.delete(agent.id)
    }
    return
  }
  const history = agent.historyEntry
  if (!history) {
    toast.error(
      translate('agentStudio.directory.noHistory', 'This Agent has no history to display yet')
    )
    return
  }
  if (await options.openNativeHistory(agent, history)) {
    return
  }
  if (!history.resume) {
    toast.error(
      translate('agentStudio.directory.noHistory', 'This Agent has no history to display yet')
    )
    return
  }
  if (await focusExistingAgentTab(agent)) {
    return
  }
  if (options.launchingAgentIds.has(agent.id)) {
    return
  }
  options.launchingAgentIds.add(agent.id)
  try {
    let store = useAppStore.getState()
    if (history.resume.executionHostId !== LOCAL_EXECUTION_HOST_ID) {
      toast.error(
        translate(
          'agentStudio.directory.remoteHistoryUnsupported',
          'This historical Agent belongs to a remote runtime; the current local Mac entry point will not mistakenly take it over'
        )
      )
      return
    }
    const historicalWorktreeId = resolveAgentHistoryWorktreeId({
      cwd: history.resume.cwd,
      executionHostId: history.resume.executionHostId,
      worktrees: store.allWorktrees?.() ?? []
    })
    const worktreeId = historicalWorktreeId ?? FLOATING_TERMINAL_WORKTREE_ID
    if (store.activeWorktreeId !== worktreeId) {
      store.setActiveWorktree(worktreeId)
      store = useAppStore.getState()
    }
    if (isNativeChatSupportedAgent(history.resume.agent)) {
      await store.updateSettings({
        experimentalNativeChat: true,
        openAgentTabsInChatByDefault: true
      })
      store = useAppStore.getState()
    }
    const startup = buildAiVaultResumeStartupForWorktree({
      state: store,
      worktreeId,
      session: history.resume
    })
    const launch = launchAiVaultSessionInNewTab({
      agent: history.resume.agent,
      worktreeId,
      ...startup
    })
    if (launch.tabId) {
      bindAgentToTerminalTab(useAppStore.getState(), agent, launch.tabId, history)
      closeDuplicateAgentTabs(agent, launch.tabId)
      const current = useAppStore.getState()
      await activateAgentChatSurface(current, { worktreeId, tabId: launch.tabId })
      const unifiedTabId = resolveUnifiedTerminalTabId(current, { worktreeId, tabId: launch.tabId })
      if (unifiedTabId && isNativeChatSupportedAgent(history.resume.agent)) {
        current.setTabViewMode(unifiedTabId, 'chat')
      }
    }
    if (launch.tabId === null) {
      const created = await launch.runtimeLaunch
      if (!created) {
        toast.error(
          translate(
            'agentStudio.directory.restoreError',
            'Unable to restore this session in the current workspace'
          )
        )
        return
      }
    }
    useAppStore.getState().setActiveTabType('terminal')
    useAppStore.getState().setActiveView('terminal')
    const current = useAppStore.getState()
    if (current.activeProjectExtension !== 'agent-chats') {
      current.closeProjectExtension()
    }
    toast.success(
      translate('agentStudio.directory.chatOpened', "Opened the Agent's central chat area")
    )
  } finally {
    options.launchingAgentIds.delete(agent.id)
  }
}
