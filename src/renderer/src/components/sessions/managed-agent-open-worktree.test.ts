import { describe, expect, it } from 'vitest'
import { FLOATING_TERMINAL_WORKTREE_ID } from '../../../../shared/constants'
import {
  isManagedAgentWorktreeAvailable,
  registeredManagedAgentWorkspaces,
  resolveManagedAgentOpenWorktree
} from './managed-agent-open-worktree'

describe('managed Agent open worktree routing', () => {
  const worktrees = [{ id: 'current-worktree' }, { id: 'bound-worktree' }]

  it('keeps an existing bound worktree when it is still registered', () => {
    expect(resolveManagedAgentOpenWorktree('bound-worktree', 'current-worktree', worktrees)).toBe(
      'bound-worktree'
    )
  })

  it('keeps the original folder workspace and path, including an archived workspace history', () => {
    const registered = registeredManagedAgentWorkspaces({
      worktrees: [{ id: 'current-worktree', path: '/code' }],
      folderWorkspaces: [{ id: 'notes', folderPath: '/notes' }]
    })
    expect(resolveManagedAgentOpenWorktree('folder:notes', 'current-worktree', registered)).toBe(
      'folder:notes'
    )
    expect(registered.find((entry) => entry.id === 'folder:notes')?.path).toBe('/notes')
  })

  it('falls back to the current worktree when the bound worktree disappeared', () => {
    expect(resolveManagedAgentOpenWorktree('orphan-worktree', 'current-worktree', worktrees)).toBe(
      'current-worktree'
    )
  })

  it('falls back to the floating workspace when no registered worktree is active', () => {
    expect(resolveManagedAgentOpenWorktree('orphan-worktree', null, worktrees)).toBe(
      FLOATING_TERMINAL_WORKTREE_ID
    )
    expect(resolveManagedAgentOpenWorktree('orphan-worktree', 'other-orphan', worktrees)).toBe(
      FLOATING_TERMINAL_WORKTREE_ID
    )
  })

  it('does not reuse a tab that belongs to an orphan worktree', () => {
    expect(isManagedAgentWorktreeAvailable('orphan-worktree', worktrees)).toBe(false)
    expect(isManagedAgentWorktreeAvailable(FLOATING_TERMINAL_WORKTREE_ID, worktrees)).toBe(true)
  })
})
