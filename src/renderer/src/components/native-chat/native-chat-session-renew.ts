import type { AgentType } from '../../../../shared/agent-status-types'
import { isSessionAgent } from '../../../../shared/session-agent'
import { useAppStore } from '../../store'
import { nativeChatWorkspaceId } from './native-chat-workspace-id'
import { agentChatSessionTabId, openAgentChatSession } from '../sessions/agent-chat-session'
import { updateManagedAgentInstance } from '../sessions/managed-agent-registry'
import { holdContinuation } from './native-chat-renew-advice'

export type NativeChatSessionRenewResult = { ok: true } | { ok: false; reason: string }

/**
 * Starts a fresh provider session for a managed Agent and points the open chat at it. This is what
 * a replacing slash command (`/clear`, `/new`) means in a provider-run chat: the Agent keeps its
 * identity and settings, the old session stays with its own system, and the next message begins a
 * new conversation.
 *
 * `continuation` is a draft for the new session's composer. It is held under the tab the new
 * session shows in before that view opens: a standalone chat's tab id changes with its session, and
 * a draft left under the old id surfaces in the old session, where the user would carry on the work
 * without the Agent's identity or Studio tools.
 */
export async function renewNativeChatSession(args: {
  agent: AgentType
  managedAgentId: string | null | undefined
  tabId: string
  cwd?: string | null
  continuation?: string
}): Promise<NativeChatSessionRenewResult> {
  const { agent, managedAgentId, tabId } = args
  if (!managedAgentId) {
    return { ok: false, reason: 'native_session_renew_requires_managed_agent' }
  }
  if (!isSessionAgent(agent)) {
    return { ok: false, reason: 'native_session_renew_unsupported_agent' }
  }
  const state = useAppStore.getState()
  const workspaceId = nativeChatWorkspaceId(state, tabId)
  const created = await window.api.nativeChat.createSession({
    agent,
    managedAgentId,
    renew: true,
    ...(workspaceId ? { workspaceId } : {}),
    ...(args.cwd ? { cwd: args.cwd } : {})
  })
  if (!created.ok) {
    return { ok: false, reason: created.error }
  }
  await updateManagedAgentInstance(managedAgentId, {
    lastOpenedAt: new Date().toISOString(),
    providerSession: created.providerSession
  })
  const standalone = state.agentChatSession
  if (standalone?.id === tabId && standalone.launchAgent) {
    if (args.continuation) {
      holdContinuation(
        agentChatSessionTabId(standalone.launchAgent, created.providerSession.id),
        args.continuation
      )
    }
    await openAgentChatSession({
      agent: standalone.launchAgent,
      worktreeId: standalone.worktreeId,
      providerSession: created.providerSession,
      managedAgentId,
      cwd: args.cwd ?? standalone.startupCwd ?? null,
      title: standalone.customTitle ?? standalone.title
    })
    return { ok: true }
  }
  if (args.continuation) {
    holdContinuation(tabId, args.continuation)
  }
  state.bindTerminalTabAgent({
    tabId,
    agent,
    managedAgentId,
    providerSession: created.providerSession
  })
  return { ok: true }
}
