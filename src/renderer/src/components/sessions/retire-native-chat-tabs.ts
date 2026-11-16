import { useEffect } from 'react'
import { useAppStore } from '@/store'
import { getConnectionIdFromState } from '@/lib/connection-context'
import { getRuntimeEnvironmentIdForWorktree } from '@/lib/worktree-runtime-owner'
import type { TerminalTab } from '../../../../shared/terminal-tab-types'
import { isRuntimeSystem, type RuntimeSystem } from '../../../../shared/session-runtime-types'
import { openAgentChatSession } from './agent-chat-session'
import { hasLiveAgentProcessForTab } from './agent-session-directory-helpers'
import { readManagedAgentInstances } from './managed-agent-registry'
import { retireUnloadedChatTabs } from './retire-unloaded-chat-tabs'

type Store = ReturnType<typeof useAppStore.getState>

type RetirableChatTab = TerminalTab & {
  launchAgent: RuntimeSystem
  initialProviderSession: NonNullable<TerminalTab['initialProviderSession']>
}

/** The tab's Agent: its launch agent, or for older tabs that never recorded one, the
 *  system of the managed Agent it was opened for. */
function chatTabAgent(tab: TerminalTab, managedSystems: Map<string, string>): RuntimeSystem | null {
  const agent =
    tab.launchAgent ?? (tab.managedAgentId ? managedSystems.get(tab.managedAgentId) : undefined)
  return isRuntimeSystem(agent) ? agent : null
}

/** A chat tab from before chats opened without a terminal: local, provider-bound, chat view. */
function retirableChatTab(
  store: Store,
  tab: TerminalTab,
  managedSystems: Map<string, string>
): RetirableChatTab | null {
  const launchAgent = chatTabAgent(tab, managedSystems)
  const providerSession = tab.initialProviderSession
  if (
    tab.viewMode !== 'chat' ||
    !launchAgent ||
    !providerSession?.id ||
    getConnectionIdFromState(store, tab.worktreeId) !== null ||
    getRuntimeEnvironmentIdForWorktree(store, tab.worktreeId) !== null
  ) {
    return null
  }
  return { ...tab, launchAgent, initialProviderSession: providerSession }
}

/**
 * Closes the chat tabs earlier versions created for every opened chat, each holding an
 * idle shell. A tab whose terminal runs the Agent itself, or that is remote, is kept;
 * the chat that was selected stays selected, now without its tab.
 */
export async function retireNativeChatTabs(
  isAgentLive: (tab: RetirableChatTab) => Promise<boolean>
): Promise<number> {
  const store = useAppStore.getState()
  // Read from main: at startup the renderer's Agent cache may not be filled yet.
  const instances = await window.api.managedAgents.list().catch(() => readManagedAgentInstances())
  const managedSystems = new Map(instances.map((instance) => [instance.id, instance.system]))
  const candidates = Object.values(store.tabsByWorktree)
    .flat()
    .flatMap((tab) => retirableChatTab(store, tab, managedSystems) ?? [])
  const retiredTabs: { worktreeId: string; tabId: string }[] = []
  for (const tab of candidates) {
    // Unknown counts as live: a tab is closed only when no Agent is seen running in it.
    const live = await isAgentLive(tab).catch(() => true)
    if (live) {
      continue
    }
    const current = useAppStore.getState()
    if (current.agentChatTabId === tab.id) {
      const opened = await openAgentChatSession({
        agent: tab.launchAgent,
        worktreeId: tab.worktreeId,
        providerSession: tab.initialProviderSession,
        managedAgentId: tab.managedAgentId,
        cwd: tab.startupCwd,
        title: tab.customTitle ?? tab.title
      })
      if (!opened) {
        continue
      }
    }
    current.closeTab(tab.id, { recordInteraction: false, reason: 'cleanup' })
    retiredTabs.push({ worktreeId: tab.worktreeId, tabId: tab.id })
  }
  // Why also in the main process: where the host owns terminal membership, a renderer
  // close only removes the tab until the next start (the session keeps its listed tabs).
  if (retiredTabs.length > 0) {
    await window.api.session.retireIdleChatTabs?.(retiredTabs)
  }
  return retiredTabs.length
}

let retired = false

/** Runs the retirement once per app start, after the saved workspace session is restored. */
export function useRetireNativeChatTabs(): void {
  const ready = useAppStore((state) => state.workspaceSessionReady)
  useEffect(() => {
    if (!ready || retired) {
      return
    }
    retired = true
    void retireNativeChatTabs((tab) => hasLiveAgentProcessForTab(tab.launchAgent, tab.id))
      .then(() => retireUnloadedChatTabs())
      .catch(() => undefined)
  }, [ready])
}
