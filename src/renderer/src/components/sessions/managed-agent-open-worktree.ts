import { FLOATING_TERMINAL_WORKTREE_ID } from '../../../../shared/constants'
import { folderWorkspaceKey } from '../../../../shared/workspace-scope'

type WorktreeIdentity = { id: string }

export function registeredManagedAgentWorkspaces(args: {
  worktrees: readonly { id: string; path: string }[]
  folderWorkspaces?: readonly { id: string; folderPath: string }[]
}): { id: string; path: string }[] {
  return [
    ...args.worktrees,
    ...(args.folderWorkspaces ?? []).map((folder) => ({
      id: folderWorkspaceKey(folder.id),
      path: folder.folderPath
    }))
  ]
}

export function isManagedAgentWorktreeAvailable(
  worktreeId: string,
  worktrees: readonly WorktreeIdentity[]
): boolean {
  return (
    worktreeId === FLOATING_TERMINAL_WORKTREE_ID ||
    worktrees.some((worktree) => worktree.id === worktreeId)
  )
}

export function resolveManagedAgentOpenWorktree(
  boundWorktreeId: string,
  activeWorktreeId: string | null,
  worktrees: readonly WorktreeIdentity[]
): string {
  if (isManagedAgentWorktreeAvailable(boundWorktreeId, worktrees)) {
    return boundWorktreeId
  }
  if (activeWorktreeId && isManagedAgentWorktreeAvailable(activeWorktreeId, worktrees)) {
    return activeWorktreeId
  }
  return FLOATING_TERMINAL_WORKTREE_ID
}
