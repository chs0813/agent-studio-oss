import type { ManagedAgentDirectorySnapshot } from '../../shared/managed-agent-directory-types'
import { emptyAgentAssignments } from '../../shared/managed-agent-directory-types'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import { StudioMcpDistributionSchema } from '../../shared/studio-mcp'
import type { ManagedAgentRoleContextStore } from '../native-session/managed-agent-role-context'
import { resolveManagedAgentInstance } from '../native-session/managed-agent-role-context'
import type { NativeMcpSources } from './native-mcp-sources'
import {
  managedAgentWorkspaceHost,
  type ManagedAgentWorkspaceSource
} from '../native-session/managed-agent-workspace-host'

export type StudioMcpStore = ManagedAgentRoleContextStore &
  Partial<ManagedAgentWorkspaceSource> & {
    saveManagedAgentProfile?: (value: unknown) => ManagedAgentDirectorySnapshot
  }

export async function saveStudioMcpDistribution(
  store: StudioMcpStore,
  sources: NativeMcpSources,
  input: unknown
): Promise<ManagedAgentDirectorySnapshot> {
  const value = StudioMcpDistributionSchema.parse(input)
  const expectedProfileRevision = value.expectedRevision
  const agent = store.getManagedAgentInstances?.().find((entry) => entry.id === value.agentId)
  const directory = store.getManagedAgentDirectory?.()
  if (!agent?.system || agent.disabled || !directory || !store.saveManagedAgentProfile) {
    throw new Error('studio_mcp_agent_unavailable')
  }
  const profile = directory.profiles.find((entry) => entry.agentId === value.agentId)
  if (
    value.refs.length &&
    (!agent.workspaceId || managedAgentWorkspaceHost(agent.workspaceId, store) !== 'local')
  ) {
    throw new Error('studio_mcp_workspace_host_unavailable')
  }
  if ((profile?.revision ?? 0) !== expectedProfileRevision) {
    throw new Error('managed_agent_profile_revision_conflict')
  }
  await sources.resolve(value.refs, agent.system)
  return store.saveManagedAgentProfile({
    agentId: value.agentId,
    expectedRevision: expectedProfileRevision,
    assignments: profile?.assignments ?? emptyAgentAssignments(),
    mcpServerRefs: value.refs
  })
}

/** Only the currently bound native Agent consumes its profile's source references. */
export async function resolveStudioMcpDistribution(
  store: (ManagedAgentRoleContextStore & Partial<ManagedAgentWorkspaceSource>) | null,
  sources: NativeMcpSources,
  binding: NativeSessionBinding
) {
  const instance = resolveManagedAgentInstance(store, binding)
  if (!instance?.id) {
    return []
  }
  const refs = store
    ?.getManagedAgentDirectory?.()
    .profiles.find((profile) => profile.agentId === instance.id)?.mcpServerRefs
  if (!refs?.length) {
    return []
  }
  if (
    !instance.workspaceId ||
    managedAgentWorkspaceHost(instance.workspaceId, store ?? undefined) !== 'local'
  ) {
    throw new Error('studio_mcp_workspace_host_unavailable')
  }
  if (instance.disabled) {
    throw new Error('studio_mcp_agent_unavailable')
  }
  return sources.resolve(refs, binding.agent)
}
