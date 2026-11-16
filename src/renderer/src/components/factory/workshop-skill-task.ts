import { useAppStore } from '@/store'
import type { AgentChatDestination } from '../../../../shared/ui-chrome-types'
import { isNativeChatSendSupportedAgent } from '../../../../shared/native-chat-agent-support'
import { hasNativeChatDraftForTab } from '../native-chat/native-chat-draft-cache'
import { openManagedAgent } from '../sessions/managed-agent-open'
import type { ManagedAgentInstance } from '../sessions/managed-agent-registry'

/** Prepare a reviewed prompt; the existing native composer owns sending and permissions. */
export async function stageWorkshopSkillTask(
  agent: ManagedAgentInstance | null,
  prompt: string,
  destination?: AgentChatDestination
): Promise<void> {
  if (!agent || !isNativeChatSendSupportedAgent(agent.system)) {
    throw new Error(
      '请选择支持原生发送的岗位 Agent · Select a role Agent with native sending support'
    )
  }
  await (destination ? openManagedAgent(agent, destination) : openManagedAgent(agent))
  const state = useAppStore.getState()
  const standalone = state.agentChatSession
  const tab =
    standalone?.launchAgent === agent.system &&
    (standalone.managedAgentId === agent.id ||
      (Boolean(agent.nativeGroupKey) &&
        Boolean(agent.providerSession?.id) &&
        standalone.initialProviderSession?.id === agent.providerSession?.id))
      ? standalone
      : state.activeWorktreeId
        ? state.tabsByWorktree[state.activeWorktreeId]?.find(
            (entry) =>
              entry.id === state.activeTabId &&
              entry.managedAgentId === agent.id &&
              entry.launchAgent === agent.system &&
              entry.viewMode === 'chat'
          )
        : undefined
  if (!tab) {
    throw new Error('岗位会话尚未就绪 · Role session is not ready')
  }
  const held = state.nativeChatLaunchDraftByTabId[tab.id]
  if ((held && !held.resolved) || hasNativeChatDraftForTab(tab.id)) {
    throw new Error(
      '请先发送或清空岗位会话中已有的草稿，再准备任务 · Send or clear the existing draft first'
    )
  }
  state.seedNativeChatLaunchDraft({
    tabId: tab.id,
    agent: agent.system,
    text: prompt,
    createdAt: Date.now()
  })
}
