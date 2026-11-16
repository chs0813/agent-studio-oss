import { FLOATING_TERMINAL_WORKTREE_ID } from '../../shared/constants'
import { normalizeExecutionHostId, type ExecutionHostId } from '../../shared/execution-host'
import { resolveFolderWorkspaceHost } from '../../shared/folder-workspace-execution-host'
import { parseWorkspaceKey } from '../../shared/workspace-scope'
import { getRepoIdFromWorktreeId } from '../../shared/worktree/id'
import {
  createRepoRowExecutionHostLookup,
  resolveWorktreeExecutionHost
} from '../../shared/worktree-execution-host-resolution'
import type { Store } from '../persistence'

export type ManagedAgentWorkspaceSource = Pick<
  Store,
  'getRepos' | 'getFolderWorkspaces' | 'getProjectGroups'
> & {
  getWorktreeMeta: (
    id: string
  ) =>
    | Pick<
        NonNullable<ReturnType<Store['getWorktreeMeta']>>,
        'hostId' | 'projectId' | 'projectHostSetupId'
      >
    | undefined
}

/** Read the existing workspace owner, never infer a host from a path. */
export function managedAgentWorkspaceHost(
  workspaceId: string,
  source?: Partial<ManagedAgentWorkspaceSource>
): ExecutionHostId | null {
  if (workspaceId === FLOATING_TERMINAL_WORKTREE_ID) {
    return 'local'
  }
  if (!source?.getRepos) {
    return null
  }
  const scope = parseWorkspaceKey(workspaceId)
  if (scope?.type === 'folder') {
    if (!source.getFolderWorkspaces || !source.getProjectGroups) {
      return null
    }
    const state = {
      folderWorkspaces: source.getFolderWorkspaces(),
      projectGroups: source.getProjectGroups(),
      repos: source.getRepos()
    }
    const workspace = state.folderWorkspaces.find((entry) => entry.id === scope.folderWorkspaceId)
    if ((workspace?.studioOwner || workspace?.studioSetup) && workspace.studioSetup !== 'ready') {
      return null
    }
    if (workspace?.executionHostId?.trim()) {
      return normalizeExecutionHostId(workspace.executionHostId)
    }
    const host = resolveFolderWorkspaceHost(state, scope.folderWorkspaceId)
    return host.kind === 'local'
      ? 'local'
      : host.kind === 'ssh'
        ? normalizeExecutionHostId(`ssh:${encodeURIComponent(host.targetId)}`)
        : null
  }
  const worktreeId = scope?.type === 'worktree' ? scope.worktreeId : workspaceId
  const hostId = source.getWorktreeMeta?.(worktreeId)?.hostId
  if (hostId?.trim() && !normalizeExecutionHostId(hostId)) {
    return null
  }
  const resolved = resolveWorktreeExecutionHost(
    createRepoRowExecutionHostLookup(source.getRepos()),
    {
      repoId: getRepoIdFromWorktreeId(worktreeId),
      hostId
    }
  )
  return resolved.kind === 'resolved' ? resolved.hostId : null
}
