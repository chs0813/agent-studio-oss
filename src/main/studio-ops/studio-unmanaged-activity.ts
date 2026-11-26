import type { AgentStatusIpcPayload } from '../../shared/agent-status-types'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import type { NativeChatQueueItem } from '../../shared/native-chat-message-queue'
import type { StudioUnmanagedRunning } from '../../shared/studio-agent-activity'
import { claimNativeChatSessionsForAgents } from '../native-chat/native-chat-session-agent-claim'
import { isActiveNativeChatQueueStatus } from '../../shared/native-chat-message-queue'

/**
 * Conversations with no managed Agent (opened from provider history, or plain terminals)
 * still run work. They are not Agents, so they stay out of the activity items; the session
 * list only needs to know a system is busy.
 */
export function readStudioUnmanagedRunning(input: {
  agents: readonly Pick<
    ManagedAgentInstance,
    'id' | 'tabId' | 'workspaceId' | 'system' | 'providerSession'
  >[]
  queueItems: readonly Pick<NativeChatQueueItem, 'status' | 'binding'>[]
  hooks: readonly Pick<
    AgentStatusIpcPayload,
    | 'providerSessionOnly'
    | 'restoredUnconfirmed'
    | 'state'
    | 'agentType'
    | 'tabId'
    | 'worktreeId'
    | 'paneKey'
    | 'providerSession'
  >[]
}): StudioUnmanagedRunning[] {
  const running = new Map<string, StudioUnmanagedRunning>()
  const claim = claimNativeChatSessionsForAgents(input.agents)
  for (const item of input.queueItems) {
    const binding = item.binding
    // A conversation since turned into an Agent shows on that Agent's row instead.
    if (binding.managedAgentId || claim(binding) || !isActiveNativeChatQueueStatus(item.status)) {
      continue
    }
    const key = `session:${binding.agent}:${binding.sessionId}`
    running.set(key, { system: binding.agent, key, sessionId: binding.sessionId })
  }
  for (const row of input.hooks) {
    if (row.providerSessionOnly || row.restoredUnconfirmed || row.state !== 'working') {
      continue
    }
    const system = row.agentType
    if (!system) {
      continue
    }
    const managed = input.agents.some(
      (agent) =>
        agent.tabId === row.tabId && agent.workspaceId === row.worktreeId && agent.system === system
    )
    if (managed) {
      continue
    }
    const key = `terminal:${row.paneKey}`
    const sessionId = row.providerSession?.id
    running.set(key, { system, key, ...(sessionId ? { sessionId } : {}) })
  }
  return [...running.values()].sort((left, right) => left.key.localeCompare(right.key))
}
