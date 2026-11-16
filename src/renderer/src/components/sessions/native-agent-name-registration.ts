import { useAppStore } from '@/store'
import { getResolvedExecutionHostIdForWorktree } from '@/lib/resolved-worktree-execution-host'
import { FLOATING_TERMINAL_WORKTREE_ID } from '../../../../shared/constants'
import { isPathInsideOrEqual } from '../../../../shared/cross-platform-path'
import { isManagedAgentSystem } from '../../../../shared/managed-agent-types'
import { discoveredOpenClawAgentId, type AgentInstanceEntry } from './agent-instance-projection'
import { createManagedAgentInstance, upsertManagedAgentInstance } from './managed-agent-registry'
import { registeredManagedAgentWorkspaces } from './managed-agent-open-worktree'

export function canNameNativeAgent(agent: AgentInstanceEntry): boolean {
  const session = agent.historyEntry ?? agent.focusEntry
  return (
    isManagedAgentSystem(agent.system) &&
    Boolean(
      agent.managed ||
      discoveredOpenClawAgentId(agent) ||
      (session?.sessionId.trim() && !session.sessionId.startsWith('process:'))
    )
  )
}

/** Explicit adoption saves only a Studio name and original provider references. */
export async function registerNativeAgentName(
  agent: AgentInstanceEntry,
  displayName: string
): Promise<void> {
  if (agent.managed || !canNameNativeAgent(agent)) {
    throw new Error('native_agent_name_mapping_unavailable')
  }
  const state = useAppStore.getState()
  const entry = agent.historyEntry ?? agent.focusEntry
  const hostId = entry?.executionHostId ?? entry?.resume?.executionHostId ?? 'local'
  const cwd = entry?.resume?.cwd ?? entry?.cwd ?? agent.cwd
  const workspace = registeredManagedAgentWorkspaces({
    worktrees: state.allWorktrees(),
    folderWorkspaces: state.folderWorkspaces
  })
    .filter(
      (worktree) =>
        getResolvedExecutionHostIdForWorktree(state, worktree.id) === hostId &&
        cwd !== null &&
        isPathInsideOrEqual(worktree.path, cwd)
    )
    .sort((left, right) => right.path.length - left.path.length)[0]
  const workspaceId = workspace?.id ?? (hostId === 'local' ? FLOATING_TERMINAL_WORKTREE_ID : null)
  if (!workspaceId) {
    throw new Error('native_agent_execution_workspace_unavailable')
  }
  const instance = createManagedAgentInstance({
    system: agent.system,
    displayName,
    workspaceId,
    workspacePath: cwd
  })
  const openClawAgentId = discoveredOpenClawAgentId(agent)
  await upsertManagedAgentInstance({
    ...instance,
    nativeGroupKey: agent.id,
    ...(openClawAgentId ? { openClawAgentId } : {}),
    ...(entry
      ? {
          providerSession: {
            key: 'session_id',
            id: entry.resume?.sessionId ?? entry.sessionId,
            ...(entry.resume?.filePath ? { transcriptPath: entry.resume.filePath } : {})
          }
        }
      : {})
  })
}
