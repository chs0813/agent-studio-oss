import { AI_VAULT_AGENTS, type AiVaultSession } from '../../../../shared/ai-vault-types'
import { normalizeAgentProviderSession } from '../../../../shared/agent-session-resume'
import { FLOATING_TERMINAL_WORKTREE_ID } from '../../../../shared/constants'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host'
import {
  isManagedAgentSystem,
  type ManagedAgentInstance,
  type ManagedAgentSystem
} from '../../../../shared/managed-agent-types'
import {
  createManagedAgentInstance,
  managedAgentIdForProviderSession,
  upsertManagedAgentInstance
} from '../sessions/managed-agent-registry'
import { isSyntheticProbeSession } from '../sessions/agent-session-synthetic-probe'

export const ROOM_MEMBER_SYSTEMS: readonly ManagedAgentSystem[] = [
  'claude',
  'hermes',
  'openclaw',
  'codex',
  'grok',
  'workbuddy',
  'antigravity',
  'opencode'
]
// The AI Vault's Antigravity rows are `agy` CLI sessions, which the ACP server cannot resume.
export const ROOM_MEMBER_VAULT_SYSTEMS = ROOM_MEMBER_SYSTEMS.flatMap((system) =>
  AI_VAULT_AGENTS.filter((candidate) => candidate === system && candidate !== 'antigravity')
)

export type RoomMemberCandidate = {
  key: string
  system: ManagedAgentSystem
  displayName: string
  detail: string
  updatedAt: string | null
  selectable: boolean
  temporary: boolean
  managedAgentId: string | null
  discoveredSession: AiVaultSession | null
}

export function roomMemberCandidates(
  managed: readonly ManagedAgentInstance[],
  discovered: readonly AiVaultSession[]
): RoomMemberCandidate[] {
  const candidates: RoomMemberCandidate[] = managed.map((agent) => ({
    key: `managed:${agent.id}`,
    system: agent.system,
    displayName: agent.displayName,
    detail: normalizeAgentProviderSession(agent.providerSession) ? '已绑定' : '尚未绑定会话',
    updatedAt: agent.lastOpenedAt ?? agent.createdAt,
    selectable: Boolean(normalizeAgentProviderSession(agent.providerSession)),
    temporary: false,
    managedAgentId: agent.id,
    discoveredSession: null
  }))
  for (const session of discovered) {
    if (
      !isManagedAgentSystem(session.agent) ||
      session.executionHostId !== LOCAL_EXECUTION_HOST_ID ||
      !normalizeAgentProviderSession({
        key: 'session_id',
        id: session.sessionId,
        ...(session.filePath ? { transcriptPath: session.filePath } : {})
      }) ||
      managedAgentIdForProviderSession(managed, session.agent, {
        id: session.sessionId,
        transcriptPath: session.filePath
      })
    ) {
      continue
    }
    const temporary =
      session.messageCount === 0 ||
      isSyntheticProbeSession({
        focusSource: 'external_discovered',
        title: session.title
      })
    candidates.push({
      key: `discovered:${session.agent}:${session.sessionId}:${session.filePath}`,
      system: session.agent,
      displayName: session.title.trim() || session.sessionId,
      detail: `${temporary ? '临时会话' : '已发现'} · ${session.sessionId.slice(0, 8)} · 待绑定验证`,
      updatedAt: session.updatedAt ?? session.modifiedAt,
      selectable: true,
      temporary,
      managedAgentId: null,
      discoveredSession: session
    })
  }
  return candidates.sort((left, right) => {
    const systemOrder =
      ROOM_MEMBER_SYSTEMS.indexOf(left.system) - ROOM_MEMBER_SYSTEMS.indexOf(right.system)
    if (systemOrder !== 0) {
      return systemOrder
    }
    if (left.selectable !== right.selectable) {
      return left.selectable ? -1 : 1
    }
    if (Boolean(left.managedAgentId) !== Boolean(right.managedAgentId)) {
      return left.managedAgentId ? -1 : 1
    }
    if (left.temporary !== right.temporary) {
      return left.temporary ? 1 : -1
    }
    return (right.updatedAt ?? '').localeCompare(left.updatedAt ?? '')
  })
}

export async function registerRoomMemberCandidate(candidate: RoomMemberCandidate): Promise<string> {
  if (!candidate.selectable) {
    throw new Error('room_member_session_unavailable')
  }
  if (candidate.managedAgentId) {
    return candidate.managedAgentId
  }
  const session = candidate.discoveredSession
  if (!session || session.executionHostId !== LOCAL_EXECUTION_HOST_ID) {
    throw new Error('room_member_session_unavailable')
  }
  const providerSession = normalizeAgentProviderSession({
    key: 'session_id',
    id: session.sessionId,
    ...(session.filePath ? { transcriptPath: session.filePath } : {})
  })
  if (!providerSession) {
    throw new Error('room_member_session_unavailable')
  }
  const existing = managedAgentIdForProviderSession(
    await window.api.managedAgents.list(),
    candidate.system,
    providerSession
  )
  if (existing) {
    return existing
  }
  const instance = createManagedAgentInstance({
    system: candidate.system,
    displayName: candidate.displayName,
    workspaceId: FLOATING_TERMINAL_WORKTREE_ID,
    workspacePath: session.cwd
  })
  await upsertManagedAgentInstance({
    ...instance,
    providerSession,
    ...(candidate.system === 'codex' ? { providerSessionLifecycle: 'durable' as const } : {})
  })
  return instance.id
}
