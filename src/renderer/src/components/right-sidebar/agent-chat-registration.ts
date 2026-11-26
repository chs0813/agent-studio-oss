import { useAppStore } from '@/store'
import { isManagedAgentSystem } from '../../../../shared/managed-agent-types'
import type { TerminalTab } from '../../../../shared/terminal-tab-types'
import { resolveTerminalTabTitle } from '../../../../shared/tab-title-resolution'
import { availableManagedAgentName } from '../../../../shared/managed-agent-name'
import { agentInstanceKeyForProviderSession } from '../sessions/agent-instance-projection'
import { bindingManagedAgentId } from '../sessions/managed-agent-binding-identity'
import {
  createManagedAgentInstance,
  readManagedAgentInstances,
  upsertManagedAgentInstance
} from '../sessions/managed-agent-registry'

/** Whether this chat can become (or already is) a directory Agent. */
export function canRegisterChatAgent(tab: TerminalTab): boolean {
  return Boolean(
    tab.managedAgentId ||
    (tab.launchAgent && isManagedAgentSystem(tab.launchAgent) && tab.initialProviderSession?.id)
  )
}

/**
 * The directory Agent of this chat. A chat that is not in the 通讯录 yet joins it under the tab's
 * name (numbered when taken), keeping its original session, and the tab is bound to the new identity.
 */
export async function ensureChatAgent(tab: TerminalTab): Promise<string> {
  if (tab.managedAgentId) {
    return tab.managedAgentId
  }
  const system = tab.launchAgent
  const session = tab.initialProviderSession
  if (!system || !isManagedAgentSystem(system) || !session?.id) {
    throw new Error('native_agent_name_mapping_unavailable')
  }
  const agents = readManagedAgentInstances()
  const known = agents.find(
    (agent) => agent.system === system && agent.providerSession?.id === session.id
  )
  const cwd = tab.startupCwd ?? null
  const instance =
    known ??
    createManagedAgentInstance({
      system,
      // Many chats share a tab title ("antigravity"); names must be unique in the 通讯录.
      displayName: availableManagedAgentName(agents, resolveTerminalTabTitle(tab, false) || system),
      workspaceId: tab.worktreeId,
      workspacePath: cwd
    })
  if (!known) {
    await upsertManagedAgentInstance({
      ...instance,
      nativeGroupKey: agentInstanceKeyForProviderSession(
        system,
        session.id,
        session.transcriptPath ?? null,
        null,
        cwd
      ),
      providerSession: {
        key: 'session_id',
        id: session.id,
        ...(session.transcriptPath ? { transcriptPath: session.transcriptPath } : {})
      }
    })
  }
  const { managedAgentId } = bindingManagedAgentId(instance)
  useAppStore.getState().bindTerminalTabAgent({
    tabId: tab.id,
    agent: system,
    managedAgentId: managedAgentId ?? undefined
  })
  return instance.id
}
