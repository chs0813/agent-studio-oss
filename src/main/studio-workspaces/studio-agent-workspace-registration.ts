import type { Store } from '../persistence'
import type { StudioAgentWorkspaceMigrationCommit } from '../../shared/studio-agent-workspace-migration'
import { parseWorkspaceKey } from '../../shared/workspace-scope'
import { splitWorktreeId } from '../../shared/worktree/id'
import { managedAgentWorkspaceHost } from '../native-session/managed-agent-workspace-host'
import { studioProjectWorkspace } from '../../shared/studio-project-directory'
import { isStudioProjectSubfolder } from './studio-project-subfolder'

type Source = Pick<
  Store,
  'getRepos' | 'getFolderWorkspaces' | 'getProjectGroups' | 'getWorktreeMeta'
>

/** Re-read original registration immediately before the synchronous binding commit. */
export function assertStudioAgentMigrationRegistration(
  source: Source,
  input: StudioAgentWorkspaceMigrationCommit
): void {
  const { target, source: previous } = input
  if (
    managedAgentWorkspaceHost(previous.workspaceId, source) !== input.expectedHostId ||
    managedAgentWorkspaceHost(target.workspaceId, source) !== input.expectedHostId
  ) {
    throw new Error('studio_agent_workspace_host_changed')
  }
  if (
    target.workspaceId === previous.workspaceId &&
    target.workspacePath === previous.workspacePath
  ) {
    return
  }
  // A project department's members share the project's own directory (or a folder inside it),
  // which no Agent owns.
  if (
    source.getRepos().some((repo) => {
      const project = studioProjectWorkspace(repo)
      return (
        project.workspaceId === target.workspaceId &&
        target.workspacePath !== null &&
        isStudioProjectSubfolder(project.workspacePath, target.workspacePath)
      )
    })
  ) {
    return
  }
  const scope = parseWorkspaceKey(target.workspaceId)
  if (scope?.type === 'folder') {
    const folder = source.getFolderWorkspaces().find((row) => row.id === scope.folderWorkspaceId)
    if (
      folder?.folderPath === target.workspacePath &&
      folder.studioOwner?.kind === 'agent' &&
      folder.studioOwner.id === previous.id
    ) {
      return
    }
  } else {
    const worktree = splitWorktreeId(target.workspaceId)
    const owner = source.getWorktreeMeta(target.workspaceId)?.studioOwner
    if (
      worktree?.worktreePath === target.workspacePath &&
      owner?.kind === 'agent' &&
      owner.id === previous.id
    ) {
      return
    }
  }
  throw new Error('studio_agent_workspace_target_changed')
}
