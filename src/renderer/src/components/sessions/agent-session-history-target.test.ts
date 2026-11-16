import { describe, expect, it } from 'vitest'
import type { Worktree } from '../../../../shared/types'
import { resolveAgentHistoryWorktreeId } from './agent-session-history-target'

const worktree = (id: string, path: string, hostId?: Worktree['hostId']): Worktree =>
  ({ id, path, repoId: 'repo-1', ...(hostId ? { hostId } : {}) }) as Worktree

describe('resolveAgentHistoryWorktreeId', () => {
  it('uses the most specific local worktree containing the historical cwd', () => {
    expect(
      resolveAgentHistoryWorktreeId({
        cwd: '/Users/dev/project/packages/app',
        executionHostId: 'local',
        worktrees: [
          worktree('root', '/Users/dev/project'),
          worktree('app', '/Users/dev/project/packages/app')
        ]
      })
    ).toBe('app')
  })

  it('does not route a remote historical session into a local worktree', () => {
    expect(
      resolveAgentHistoryWorktreeId({
        cwd: '/Users/dev/project',
        executionHostId: 'ssh:remote',
        worktrees: [worktree('local', '/Users/dev/project')]
      })
    ).toBeNull()
  })
})
