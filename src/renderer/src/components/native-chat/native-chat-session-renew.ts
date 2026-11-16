import type { AgentType } from '../../../../shared/agent-status-types'
import { isSessionAgent } from '../../../../shared/session-agent'
import { useAppStore } from '../../store'
import { openAgentChatSession } from '../sessions/agent-chat-session'
import { updateManagedAgentInstance } from '../sessions/managed-agent-registry'

export type NativeChatSessionRenewResult = { ok: true } | { ok: false; reason: string }

/**
 * Starts a fresh provider session for a managed Agent and points the open chat at it. This is what
 * a replacing slash command (`/clear`, `/new`) means in a provider-run chat: the Agent keeps its
 * identity and settings, the old session stays with its own system, and the next message begins a
 * new conversation.
 */
export async function renewNativeChatSession(args: {
  agent: AgentType
  managedAgentId: string | null | undefined
  tabId: string
  cwd?: string | null
}): Promise<NativeChatSessionRenewResult> {
  const { agent, managedAgentId, tabId } = args
  if (!managedAgentId) {
    return { ok: false, reason: 'native_session_renew_requires_managed_agent' }
  }
  if (!isSessionAgent(agent)) {
    return { ok: false, reason: 'native_session_renew_unsupported_agent' }
  }
  const created = await window.api.nativeChat.createSession({
    agent,
    managedAgentId,
    ...(args.cwd ? { cwd: args.cwd } : {})
  })
  if (!created.ok) {
    return { ok: false, reason: created.error }
  }
  await updateManagedAgentInstance(managedAgentId, {
    lastOpenedAt: new Date().toISOString(),
    providerSession: created.providerSession
  })
  const state = useAppStore.getState()
  const standalone = state.agentChatSession
  if (standalone?.id === tabId && standalone.launchAgent) {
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
  state.bindTerminalTabAgent({
    tabId,
    agent,
    managedAgentId,
    providerSession: created.providerSession
  })
  return { ok: true }
}
