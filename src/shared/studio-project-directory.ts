import type { Repo } from './repo-types'
import { getProjectIdentityKey } from './project-host-setup-projection'
import { getRepoMainWorktreeId } from './worktree/id'

type ProjectRepo = Pick<Repo, 'id' | 'path' | 'upstream' | 'repoIcon' | 'gitRemoteIdentity'>

/** The added repository or folder a business project id names, if it is still added. */
export function studioProjectRepo<R extends ProjectRepo>(
  repos: readonly R[],
  projectId: string | null | undefined
): R | undefined {
  return projectId ? repos.find((repo) => getProjectIdentityKey(repo) === projectId) : undefined
}

/** A project department's members all work in the project's own directory. */
export function studioProjectWorkspace(repo: Pick<Repo, 'id' | 'path'>): {
  workspaceId: string
  workspacePath: string
} {
  return { workspaceId: getRepoMainWorktreeId(repo), workspacePath: repo.path }
}
