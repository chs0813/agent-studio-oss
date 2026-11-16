import type { ManagedAgentSource } from '../startup/studio-orchestration-runtime'
import type { NativeSessionAdapter } from '../../shared/native-session-adapter-types'
import { managedAgentWorkspaceHost } from '../native-session/managed-agent-workspace-host'
import { createNativeChatSession } from '../ipc/native-chat-create-session'
import {
  managedCodexSessionLifecycle,
  type ManagedCodexSessionStore
} from '../native-session/managed-codex-session-lifecycle'

function hasManagedCodexSessionStore(
  store: ManagedAgentSource
): store is ManagedAgentSource & ManagedCodexSessionStore {
  return Boolean(store.updateManagedAgentInstance && store.flushOrThrow)
}
export function bindStudioWorkflowSessionStore(store: ManagedAgentSource): void {
  if (hasManagedCodexSessionStore(store)) {
    managedCodexSessionLifecycle.bindStore(store)
  }
}

/** Private-session creation/resume stays with its original owner; no synthetic model turn is sent. */
export async function prepareStudioWorkflowAgentSession(
  store: ManagedAgentSource,
  adapters: ReadonlyMap<string, NativeSessionAdapter>,
  agentId: string
): Promise<string> {
  let agent = store.getManagedAgentInstances().find((entry) => entry.id === agentId)
  if (!agent || agent.disabled || managedAgentWorkspaceHost(agent.workspaceId, store) !== 'local') {
    throw new Error('studio_workflow_agent_unavailable')
  }
  const adapter = adapters.get(agent.system)
  if (!adapter) {
    throw new Error('studio_workflow_provider_unavailable')
  }
  if (!agent.providerSession) {
    const update = store.updateManagedAgentInstance?.bind(store)
    const flush = store.flushOrThrow?.bind(store)
    if (!update || !flush) {
      throw new Error('studio_workflow_session_store_unavailable')
    }
    const result = await createNativeChatSession(
      { agent: agent.system, managedAgentId: agentId, cwd: agent.workspacePath },
      adapters,
      {
        getManagedAgentInstances: () => store.getManagedAgentInstances(),
        updateManagedAgentInstance: update,
        flushOrThrow: flush
      }
    )
    if (!result.ok) {
      throw new Error('studio_workflow_session_creation_failed')
    }
    agent = store.getManagedAgentInstances().find((entry) => entry.id === agentId)
  }
  if (!agent?.providerSession) {
    throw new Error('studio_workflow_provider_session_unavailable')
  }
  return agent.system === 'codex'
    ? managedCodexSessionLifecycle.prepare(agentId, adapter)
    : agent.providerSession.id
}
