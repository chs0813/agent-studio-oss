import type {
  NativeSessionAdapter,
  NativeSessionBinding
} from '../../shared/native-session-adapter-types'
import { studioAgentModelDefault } from '../../shared/studio-agent-model-default'
import { createNativeChatSession } from '../ipc/native-chat-create-session'
import type { ManagedAgentSource } from '../startup/studio-orchestration-runtime'
import { privateSessionBinding } from '../studio-staffing/studio-model-tier-sessions'
import { studioAgentChosenModel } from '../studio-staffing/studio-agent-model-choice'

/** Hiring, private chat and Room bootstrap share the durable primary-session creator. */
export async function ensureStudioAgentSession(
  agentId: string,
  store: ManagedAgentSource,
  adapters: ReadonlyMap<string, NativeSessionAdapter>,
  replacement?: { sessionId: string; model: string }
): Promise<NativeSessionBinding> {
  const agent = store.getManagedAgentInstances().find((entry) => entry.id === agentId)
  if (!agent || agent.disabled) {
    throw new Error('studio_dm_agent_unavailable')
  }
  const existing = privateSessionBinding(agent)
  const { updateManagedAgentInstance, flushOrThrow } = store
  if (!updateManagedAgentInstance || !flushOrThrow) {
    if (
      existing &&
      !replacement &&
      (agent.system !== 'codex' || agent.providerSessionLifecycle === 'durable')
    ) {
      return { ...existing, workspaceId: agent.workspaceId }
    }
    throw new Error('studio_dm_session_store_unavailable')
  }
  const directory = store.getManagedAgentDirectory?.()
  // The Agent's own pick first, then its tier; the same order every Studio-made session uses.
  const model =
    replacement?.model ??
    studioAgentChosenModel(agent.id, agent.system) ??
    (directory ? studioAgentModelDefault(directory, agent).model : null)
  const result = await createNativeChatSession(
    {
      agent: agent.system,
      managedAgentId: agentId,
      workspaceId: agent.workspaceId,
      cwd: agent.workspacePath,
      ...(agent.openClawAgentId ? { agentInstanceId: agent.openClawAgentId } : {})
    },
    adapters,
    {
      getManagedAgentInstances: () => store.getManagedAgentInstances(),
      updateManagedAgentInstance: updateManagedAgentInstance.bind(store),
      flushOrThrow: flushOrThrow.bind(store)
    },
    model ? { model, replaceSessionId: replacement?.sessionId } : undefined
  )
  if (!result.ok) {
    throw new Error(result.error)
  }
  const current = store.getManagedAgentInstances().find((entry) => entry.id === agentId)
  const binding = current ? privateSessionBinding(current) : null
  if (!binding) {
    throw new Error('studio_dm_session_unavailable')
  }
  return { ...binding, workspaceId: current?.workspaceId }
}
