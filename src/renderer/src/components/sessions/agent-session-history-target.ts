import { isPathInsideOrEqual } from '../../../../shared/cross-platform-path'
import {
  LOCAL_EXECUTION_HOST_ID,
  normalizeExecutionHostId,
  type ExecutionHostId
} from '../../../../shared/execution-host'
import type { Worktree } from '../../../../shared/types'

export function resolveAgentHistoryWorktreeId(args: {
  cwd: string | null
  executionHostId?: ExecutionHostId | null
  worktrees: readonly Worktree[]
}): string | null {
  const sessionHostId = normalizeExecutionHostId(args.executionHostId)
  if (sessionHostId && sessionHostId !== LOCAL_EXECUTION_HOST_ID) {
    return null
  }
  if (!args.cwd) {
    return null
  }
  return (
    args.worktrees
      .filter((worktree) => {
        const worktreeHostId = normalizeExecutionHostId(worktree.hostId)
        return (
          (!worktreeHostId || worktreeHostId === LOCAL_EXECUTION_HOST_ID) &&
          isPathInsideOrEqual(worktree.path, args.cwd!)
        )
      })
      .sort((left, right) => right.path.length - left.path.length)[0]?.id ?? null
  )
}
