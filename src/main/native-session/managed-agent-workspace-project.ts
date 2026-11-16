import { FLOATING_TERMINAL_WORKTREE_ID } from '../../shared/constants'
import { parseWorkspaceKey } from '../../shared/workspace-scope'
import { getRepoIdFromWorktreeId } from '../../shared/worktree/id'
import type { Store } from '../persistence'
import {
  managedAgentWorkspaceHost,
  type ManagedAgentWorkspaceSource
} from './managed-agent-workspace-host'

export type ManagedAgentWorkspaceProjectSource = Partial<ManagedAgentWorkspaceSource> &
  Partial<Pick<Store, 'getProjects' | 'getProjectHostSetups' | 'getManagedAgentDirectory'>>

/** Execution ownership comes from the host catalog, not an Agent's profile assignments. */
export function managedAgentWorkspaceProject(
  workspaceId: string,
  source?: ManagedAgentWorkspaceProjectSource
): { id: string; displayName: string; hostSetupId: string } | null {
  const scope = parseWorkspaceKey(workspaceId)
  if (
    workspaceId === FLOATING_TERMINAL_WORKTREE_ID ||
    scope?.type === 'folder' ||
    !source?.getProjects ||
    !source.getProjectHostSetups
  ) {
    return null
  }
  const hostId = managedAgentWorkspaceHost(workspaceId, source)
  if (!hostId) {
    return null
  }
  const worktreeId = scope?.type === 'worktree' ? scope.worktreeId : workspaceId
  const repoId = getRepoIdFromWorktreeId(worktreeId)
  const meta = source.getWorktreeMeta?.(worktreeId)
  const setups = source
    .getProjectHostSetups()
    .filter(
      (setup) =>
        setup.repoId === repoId &&
        setup.hostId === hostId &&
        (!meta?.projectHostSetupId || setup.id === meta.projectHostSetupId) &&
        (!meta?.projectId || setup.projectId === meta.projectId)
    )
  if (setups.length !== 1) {
    return null
  }
  const setup = setups[0]
  const project = source.getProjects().find((entry) => entry.id === setup.projectId)
  return project
    ? { id: project.id, displayName: project.displayName, hostSetupId: setup.id }
    : null
}
