import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import type { ManagedAgentAccessSnapshot } from '../../shared/managed-agent-access-types'
import type { NativeSessionAdapter } from '../../shared/native-session-adapter-types'
import type { RoomV2Runtime } from '../room-v2/room-v2-runtime'
import { managedAgentWorkspaceHost } from '../native-session/managed-agent-workspace-host'
import {
  managedAgentWorkspaceProject,
  type ManagedAgentWorkspaceProjectSource
} from '../native-session/managed-agent-workspace-project'
import { managedAgentProjectMembership } from '../native-session/managed-agent-project-membership'
import { roomSessionRetirable } from './managed-agent-room-session-retirement'
import { sessionDirectoryKept } from './managed-agent-session-directory'

export type ManagedAgentAccessSources = {
  adapters: ReadonlyMap<
    string,
    Pick<NativeSessionAdapter, 'capabilities' | 'hostPolicy' | 'getRuntimeFacts' | 'supportsTools'>
  >
  roomV2?: Pick<RoomV2Runtime, 'getStatus' | 'repository' | 'listOperatorGrants'>
  workspaceSource?: ManagedAgentWorkspaceProjectSource
}

export function projectManagedAgentAccess(
  instances: readonly ManagedAgentInstance[],
  sources: ManagedAgentAccessSources,
  now = new Date()
): ManagedAgentAccessSnapshot {
  const agents: ManagedAgentAccessSnapshot['agents'] = instances.map((instance) => ({
    agentId: instance.id,
    capabilities: sources.adapters.get(instance.system)?.capabilities ?? null,
    hostPolicy: sources.adapters.get(instance.system)?.hostPolicy ?? null,
    runtimeFacts: instance.providerSession
      ? (sources.adapters.get(instance.system)?.getRuntimeFacts?.(instance.providerSession.id) ??
        null)
      : null,
    workspace: {
      id: instance.workspaceId,
      path: instance.workspacePath,
      hostId: managedAgentWorkspaceHost(instance.workspaceId, sources.workspaceSource),
      project: managedAgentWorkspaceProject(instance.workspaceId, sources.workspaceSource),
      projectMembership: managedAgentProjectMembership(instance, sources.workspaceSource)
    },
    rooms: []
  }))
  const byId = new Map(agents.map((agent) => [agent.agentId, agent]))
  const runtime = sources.roomV2
  const roomAuthorityAvailable = runtime?.getStatus().ready === true
  if (runtime && roomAuthorityAvailable) {
    for (const room of runtime.repository.listRooms()) {
      const members = runtime.repository.listMembers(room.id)
      if (!members.some((member) => byId.has(member.agentId))) {
        continue
      }
      const grants = runtime.listOperatorGrants(room.id)
      for (const member of members) {
        const binding = runtime.repository.getConversationBinding(room.id, member.agentId)
        const currentSystem = instances.find((instance) => instance.id === member.agentId)?.system
        const runtimeFacts =
          room.status === 'active' &&
          member.status === 'active' &&
          binding?.status === 'active' &&
          binding.provider === currentSystem
            ? (sources.adapters.get(binding.provider)?.getRuntimeFacts?.(binding.sessionRef) ??
              null)
            : null
        byId.get(member.agentId)?.rooms.push({
          roomId: room.id,
          title: room.title,
          roomStatus: room.status,
          memberStatus: member.status,
          runtimeFacts,
          sessionRetirable: roomSessionRetirable(runtime.repository, room, member),
          sessionDirectoryKept: sessionDirectoryKept(
            runtimeFacts?.cwd,
            instances.find((instance) => instance.id === member.agentId)?.workspacePath
          ),
          grants: grants.filter((grant) => grant.subjectAgentId === member.agentId)
        })
      }
    }
  }
  return { observedAt: now.toISOString(), roomAuthorityAvailable, agents }
}
