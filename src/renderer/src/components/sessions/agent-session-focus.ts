import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import { isNativeChatSupportedAgent } from '@/lib/native-chat-supported-agent'
import { useAppStore } from '@/store'
import type { AgentInstanceEntry } from './agent-instance-projection'
import {
  activateAgentChatSurface,
  bindAgentToTerminalTab,
  resolveUnifiedTerminalTabId,
  shouldKeepFocusedAgentTab
} from './agent-session-directory-helpers'

/** Focus a live runtime projection. Returns false when durable history should
 * take over because the projection is stale or its process already exited. */
export async function focusProjectedAgent(agent: AgentInstanceEntry): Promise<boolean> {
  const focusEntry = agent.focusEntry
  if (!focusEntry) {
    return false
  }
  const result = await window.api.sessionRuntime.focus({
    source: focusEntry.focusSource,
    system: agent.system,
    paneKey: focusEntry.paneKey ?? undefined,
    tabId: focusEntry.tabId ?? undefined,
    sessionId: focusEntry.sessionId
  })
  if (!result.ok) {
    if (agent.historyEntry?.resume) {
      return false
    }
    toast.error(
      `${translate('agentStudio.directory.openError', 'Unable to open Agent:')}${result.unblockTrigger ?? result.message}`
    )
    return true
  }

  const store = useAppStore.getState()
  await activateAgentChatSurface(store, { worktreeId: result.worktreeId, tabId: result.tabId })
  bindAgentToTerminalTab(store, agent, result.tabId, focusEntry)
  if (isNativeChatSupportedAgent(agent.system)) {
    if (store.settings?.experimentalNativeChat !== true) {
      await store.updateSettings({ experimentalNativeChat: true })
    }
    const current = useAppStore.getState()
    const unifiedTabId = resolveUnifiedTerminalTabId(current, {
      worktreeId: result.worktreeId,
      tabId: result.tabId
    })
    if (unifiedTabId) {
      current.setTabViewMode(unifiedTabId, 'chat')
    }
  }
  return shouldKeepFocusedAgentTab(
    agent.system,
    result.tabId,
    agent.historyEntry?.resume !== null && agent.historyEntry?.resume !== undefined
  )
}
