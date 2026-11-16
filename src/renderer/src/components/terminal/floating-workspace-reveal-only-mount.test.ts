import { describe, expect, it } from 'vitest'
import { FLOATING_TERMINAL_WORKTREE_ID } from '../../../../shared/constants'
import { planColdActivationTabDeferral } from './background-terminal-worktree-mount'
import { mountsTerminalTabsOnlyWhenRevealed } from './floating-workspace-reveal-only-mount'

describe('floating workspace reveal-only mounting', () => {
  it('applies only to the floating Agent session workspace', () => {
    expect(mountsTerminalTabsOnlyWhenRevealed(FLOATING_TERMINAL_WORKTREE_ID)).toBe(true)
    expect(mountsTerminalTabsOnlyWhenRevealed('repo::/worktree')).toBe(false)
    expect(mountsTerminalTabsOnlyWhenRevealed(null)).toBe(false)
  })

  it('mounts only the visible tab when every hidden tab is deferrable', () => {
    const restrictions = new Map<string, ReadonlySet<string>>()
    const deferred = new Map<string, ReadonlySet<string>>()
    const deferredNow = planColdActivationTabDeferral({
      restrictions,
      deferredMountTabIdsByWorktree: deferred,
      worktreeId: FLOATING_TERMINAL_WORKTREE_ID,
      allTabIds: ['a', 'b', 'c'],
      isTabLive: () => false,
      isTabDeferrable: () => true,
      immediateTabIds: new Set(['b'])
    })
    expect(deferredNow).toBe(true)
    expect([...(restrictions.get(FLOATING_TERMINAL_WORKTREE_ID) ?? [])]).toEqual(['b'])
    expect([...(deferred.get(FLOATING_TERMINAL_WORKTREE_ID) ?? [])].sort()).toEqual(['a', 'c'])
  })
})
