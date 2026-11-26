import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import { useAppStore } from '@/store'
import { buildAiVaultResumeStartupForWorktree } from '@/lib/ai-vault-resume-command'
import { launchAiVaultSessionInNewTab } from '@/lib/launch-ai-vault-session'
import { isResumableTuiAgent } from '../../../../shared/agent-session-resume'
import type { TerminalTab } from '../../../../shared/terminal-tab-types'
import { AI_VAULT_AGENTS, type AiVaultAgent } from '../../../../shared/ai-vault-types'
import { activateAgentChatSurface } from './agent-session-directory-helpers'
import { launchManagedAgent } from './managed-agent-launch'
import { readManagedAgentInstances } from './managed-agent-registry'
import { isActiveNativeChatQueueStatus } from '../../../../shared/native-chat-message-queue'

function resumableAgent(agent: TerminalTab['launchAgent']): AiVaultAgent | null {
  const known = AI_VAULT_AGENTS.find((entry) => entry === agent)
  return known && isResumableTuiAgent(known) ? known : null
}

/** Whether a chat shown without a terminal tab can be continued in the Agent's own TUI. */
export function canOpenAgentChatInTerminal(tab: TerminalTab): boolean {
  return Boolean(tab.initialProviderSession?.id && resumableAgent(tab.launchAgent))
}

/**
 * Why: a Studio-run reply is a headless process with no terminal to show; resuming the same
 * session in a TUI meanwhile starts a second writer that forks the conversation.
 */
async function isProviderTurnRunning(
  agent: AiVaultAgent,
  sessionId: string,
  tab: TerminalTab
): Promise<boolean> {
  try {
    const queue = await window.api.nativeChat.getQueue(agent, sessionId, {
      ...(tab.startupCwd ? { cwd: tab.startupCwd } : {}),
      ...(tab.managedAgentId ? { managedAgentId: tab.managedAgentId } : {})
    })
    return (
      queue.blockedReason === 'external_working' ||
      queue.items.some((item) => isActiveNativeChatQueueStatus(item.status))
    )
  } catch {
    // Without a queue reading (web client, older host) the terminal opens as before.
    return false
  }
}

/**
 * Resumes a standalone chat's session in a new terminal tab and shows that tab.
 *
 * Why explicit: a chat no longer has a terminal behind it, so the TUI exists only when the
 * user asks for it — one tab and one shell per request, never one per opened chat.
 */
export async function openAgentChatInTerminal(tab: TerminalTab): Promise<void> {
  const agent = resumableAgent(tab.launchAgent)
  const providerSession = tab.initialProviderSession
  if (!agent || !providerSession) {
    return
  }
  // A terminal already resuming this session is shown again rather than started twice.
  const opened = (useAppStore.getState().tabsByWorktree[tab.worktreeId] ?? []).find(
    (entry) =>
      entry.viewMode !== 'chat' &&
      entry.launchAgent === agent &&
      entry.initialProviderSession?.id === providerSession.id
  )
  if (opened) {
    await activateAgentChatSurface(useAppStore.getState(), {
      worktreeId: tab.worktreeId,
      tabId: opened.id
    })
    return
  }
  if (await isProviderTurnRunning(agent, providerSession.id, tab)) {
    toast.info(
      translate(
        'agentStudio.chat.openInTerminalBusy',
        'This chat is still running. Open it in a terminal after this reply finishes, or stop it first.'
      )
    )
    return
  }
  const managed = tab.managedAgentId
    ? readManagedAgentInstances().find((entry) => entry.id === tab.managedAgentId)
    : undefined
  // A managed Agent keeps its own launch arguments (a read-only Codex stays read-only).
  const launch = managed
    ? await launchManagedAgent({ ...managed, providerSession }, tab.worktreeId)
    : launchAiVaultSessionInNewTab({
        agent,
        worktreeId: tab.worktreeId,
        providerSession,
        ...buildAiVaultResumeStartupForWorktree({
          state: useAppStore.getState(),
          worktreeId: tab.worktreeId,
          session: {
            agent,
            sessionId: providerSession.id,
            cwd: tab.startupCwd ?? null,
            codexHome: null,
            filePath: providerSession.transcriptPath ?? '',
            resumeCommand: ''
          }
        })
      })
  if (!launch?.tabId) {
    toast.error(
      translate('agentStudio.chat.openInTerminalFailed', 'Could not open this chat in a terminal')
    )
    return
  }
  const store = useAppStore.getState()
  // The tab carries the chat's identity, so its details and status read as the same Agent.
  store.bindTerminalTabAgent({
    tabId: launch.tabId,
    agent,
    ...(tab.managedAgentId ? { managedAgentId: tab.managedAgentId } : {}),
    providerSession
  })
  if (tab.customTitle) {
    store.updateTabTitle(launch.tabId, tab.customTitle)
  }
  await activateAgentChatSurface(store, { worktreeId: tab.worktreeId, tabId: launch.tabId })
}
