import { dirname } from 'node:path'
import type { Repo } from '../../shared/repo-types'
import { getRepoExecutionHostId, LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host'
import { localPathsEqual } from '../local-path-identity'

export type StudioProjectFolderPlan = {
  /** Child folders of the projects root that no project points at yet. */
  add: string[]
  /** Projects mounted from the root whose folder is gone from disk. */
  remove: Repo[]
}

/** A project this machine mounted straight out of the projects root. */
export function isMountedStudioProject(repo: Repo, root: string): boolean {
  return (
    !repo.connectionId &&
    getRepoExecutionHostId(repo) === LOCAL_EXECUTION_HOST_ID &&
    localPathsEqual(dirname(repo.path), root)
  )
}

/**
 * What the projects root and the project catalog disagree on.
 * Why: the folder on disk is the project, so the catalog follows the root.
 */
export function planStudioProjectFolders(input: {
  root: string
  children: readonly string[]
  repos: readonly Repo[]
}): StudioProjectFolderPlan {
  const { root, children, repos } = input
  const local = repos.filter((repo) => !repo.connectionId)
  const tracked = (path: string): boolean => local.some((repo) => localPathsEqual(repo.path, path))
  const onDisk = (path: string): boolean => children.some((child) => localPathsEqual(child, path))
  return {
    add: children.filter((child) => !tracked(child)),
    remove: repos.filter((repo) => isMountedStudioProject(repo, root) && !onDisk(repo.path))
  }
}
