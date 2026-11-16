import { useEffect, useMemo } from 'react'
import { useAppStore } from '@/store'
import type { TerminalTab } from '../../../../shared/types'
import { resolveTerminalTabTitle } from '../../../../shared/tab-title-resolution'
import type { AgentInstanceEntry } from './agent-instance-projection'
import type { RuntimeSystem } from './types'
import {
  bindManagedAgentProviderSession,
  managedAgentProviderSessionChanged,
  providerSessionForManagedAgentState,
  updateManagedAgentInstance,
  type ManagedAgentInstance
} from './managed-agent-registry'
import {
  hasUnreadAgentCompletionForTerminalTab,
  isTerminalTabActivityLive,
  resolveTerminalTabActivityStatus
} from '../tab-bar/terminal-tab-activity-status'

export type AgentDirectoryActivity = 'running' | 'unread' | 'idle'

/** Existing managed identity owns its current tab label; native bindings stay untouched. */
export function syncManagedAgentTabNames(
  instances: readonly ManagedAgentInstance[],
  tabsByWorktree: Readonly<Record<string, readonly TerminalTab[]>>,
  updateTitle: (tabId: string, title: string) => void
): void {
  const byId = new Map(instances.map((instance) => [instance.id, instance]))
  for (const tab of Object.values(tabsByWorktree).flat()) {
    const instance = tab.managedAgentId ? byId.get(tab.managedAgentId) : undefined
    if (
      instance &&
      tab.launchAgent === instance.system &&
      resolveTerminalTabTitle(tab, false) !== instance.displayName
    ) {
      updateTitle(tab.id, instance.displayName)
    }
  }
}

function entryOwnsProviderSession(
  entry: AgentInstanceEntry,
  sessionId: string,
  agent: TerminalTab['launchAgent']
): boolean {
  if (agent && entry.system !== agent) {
    return false
  }
  return [entry.focusEntry, entry.historyEntry, ...entry.sessions].some(
    (session) => session?.sessionId === sessionId || session?.resume?.sessionId === sessionId
  )
}

export function resolveAgentEntryForTab(
  tab: Pick<TerminalTab, 'id' | 'launchAgent' | 'managedAgentId' | 'initialProviderSession'>,
  entries: readonly AgentInstanceEntry[]
): AgentInstanceEntry | null {
  if (tab.managedAgentId) {
    const managed = entries.find((entry) => entry.managed?.id === tab.managedAgentId)
    if (managed) {
      return managed
    }
  }
  const focused = entries.find(
    (entry) =>
      entry.focusEntry?.tabId === tab.id || entry.focusEntry?.paneKey?.startsWith(`${tab.id}:`)
  )
  if (focused) {
    return focused
  }
  const sessionId = tab.initialProviderSession?.id
  return sessionId
    ? (entries.find((entry) => entryOwnsProviderSession(entry, sessionId, tab.launchAgent)) ?? null)
    : null
}

export function resolveActiveAgentEntry(args: {
  activeTabId: string | null
  tabsByWorktree: Record<string, readonly TerminalTab[]>
  entries: readonly AgentInstanceEntry[]
}): AgentInstanceEntry | null {
  if (!args.activeTabId) {
    return null
  }
  const activeTab = Object.values(args.tabsByWorktree)
    .flat()
    .find((tab) => tab.id === args.activeTabId)
  return activeTab ? resolveAgentEntryForTab(activeTab, args.entries) : null
}

export function useAgentSessionTabState(args: {
  open: boolean
  selectedSystem: RuntimeSystem
  entries: readonly AgentInstanceEntry[]
  managedInstances: readonly ManagedAgentInstance[]
  onSelectSystem: (system: RuntimeSystem) => void
  onSelectAgent: (id: string) => void
  onSelectSession: (id: string | null) => void
  onManagedInstancesChanged: (instances: ManagedAgentInstance[]) => void
}): {
  activityByAgentId: Record<string, AgentDirectoryActivity>
} {
  const {
    entries,
    managedInstances,
    onManagedInstancesChanged,
    onSelectAgent,
    onSelectSession,
    onSelectSystem,
    open,
    selectedSystem
  } = args
  const activeTabId = useAppStore((state) => state.activeTabId)
  const tabsByWorktree = useAppStore((state) => state.tabsByWorktree)
  useEffect(() => {
    syncManagedAgentTabNames(
      managedInstances,
      tabsByWorktree,
      useAppStore.getState().updateTabTitle
    )
  }, [managedInstances, tabsByWorktree])
  const agentStatusByPaneKey = useAppStore((state) => state.agentStatusByPaneKey)
  const agentStatusEpoch = useAppStore((state) => state.agentStatusEpoch)
  const runtimePaneTitlesByTabId = useAppStore((state) => state.runtimePaneTitlesByTabId)
  const ptyIdsByTabId = useAppStore((state) => state.ptyIdsByTabId)
  const terminalLayoutsByTabId = useAppStore((state) => state.terminalLayoutsByTabId)
  const unreadAgentCompletionPanes = useAppStore((state) => state.unreadAgentCompletionPanes)
  // A chat shown without a terminal tab is the active one while it is selected.
  const chatSession = useAppStore((state) => state.agentChatSession)
  const activeEntry = useMemo(
    () =>
      chatSession
        ? resolveAgentEntryForTab(chatSession, entries)
        : resolveActiveAgentEntry({ activeTabId, tabsByWorktree, entries }),
    [activeTabId, chatSession, entries, tabsByWorktree]
  )
  const activeTab = useMemo(
    () =>
      chatSession ??
      Object.values(tabsByWorktree)
        .flat()
        .find((tab) => tab.id === activeTabId),
    [activeTabId, chatSession, tabsByWorktree]
  )
  const activityByAgentId = useMemo(() => {
    const result: Record<string, AgentDirectoryActivity> = {}
    for (const tab of [
      ...Object.values(tabsByWorktree).flat(),
      ...(chatSession ? [chatSession] : [])
    ]) {
      const entry = resolveAgentEntryForTab(tab, entries)
      if (!entry) {
        continue
      }
      const activity = resolveTerminalTabActivityStatus({
        tab,
        agentStatusByPaneKey,
        agentStatusEpoch,
        runtimePaneTitlesByTabId,
        ptyIdsByTabId,
        terminalLayout: terminalLayoutsByTabId?.[tab.id]
      })
      const next = isTerminalTabActivityLive(activity)
        ? 'running'
        : hasUnreadAgentCompletionForTerminalTab(unreadAgentCompletionPanes, tab.id)
          ? 'unread'
          : 'idle'
      const current = result[entry.id]
      if (current !== 'running' && (next === 'running' || current !== 'unread')) {
        result[entry.id] = next
      }
    }
    return result
  }, [
    agentStatusByPaneKey,
    agentStatusEpoch,
    chatSession,
    entries,
    ptyIdsByTabId,
    runtimePaneTitlesByTabId,
    tabsByWorktree,
    terminalLayoutsByTabId,
    unreadAgentCompletionPanes
  ])

  useEffect(() => {
    if (!open || !activeEntry) {
      return
    }
    onSelectAgent(activeEntry.id)
    onSelectSession(activeTab?.initialProviderSession?.id ?? null)
    if (activeEntry.system !== selectedSystem) {
      onSelectSystem(activeEntry.system)
      return
    }
    requestAnimationFrame(() => {
      document
        .querySelector<HTMLElement>(`[data-agent-instance="${CSS.escape(activeEntry.id)}"]`)
        ?.scrollIntoView({ block: 'nearest' })
    })
  }, [activeEntry, activeTab, onSelectAgent, onSelectSession, onSelectSystem, open, selectedSystem])

  useEffect(() => {
    for (const instance of managedInstances) {
      const providerSession = providerSessionForManagedAgentState(instance, agentStatusByPaneKey)
      if (
        !providerSession ||
        !managedAgentProviderSessionChanged(instance.providerSession, providerSession)
      ) {
        continue
      }
      bindManagedAgentProviderSession(
        instance,
        providerSession,
        useAppStore.getState().bindTerminalTabAgent
      )
      void updateManagedAgentInstance(instance.id, { providerSession })
        .then(onManagedInstancesChanged)
        .catch(() => {
          // A later status update can retry without replacing the durable identity.
        })
    }
  }, [agentStatusByPaneKey, managedInstances, onManagedInstancesChanged])

  return { activityByAgentId }
}
