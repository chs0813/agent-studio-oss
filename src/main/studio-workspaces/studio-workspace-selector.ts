import { parseWorkspaceKey } from '../../shared/workspace-scope'

/** Preserve the original runtime selector, including folder and full-path worktree identities. */
export function studioWorkspaceSelector(workspaceId: string): string {
  const scope = parseWorkspaceKey(workspaceId)
  return scope?.type === 'folder'
    ? workspaceId
    : `id:${scope?.type === 'worktree' ? scope.worktreeId : workspaceId}`
}
