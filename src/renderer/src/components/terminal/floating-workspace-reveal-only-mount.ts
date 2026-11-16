import { FLOATING_TERMINAL_WORKTREE_ID } from '../../../../shared/constants'

/**
 * The Agent session page keeps one terminal tab per Agent ever opened in the floating workspace.
 * Mounting all of them on activation started one login shell each (60+ at once) for chats that
 * run over their provider transport and need no shell until the user opens that tab, so this
 * workspace mounts a hidden tab only when it is revealed. Agent status still comes from the hook
 * server; a surviving daemon PTY keeps its output and replays it on reveal.
 */
export function mountsTerminalTabsOnlyWhenRevealed(worktreeId: string | null | undefined): boolean {
  return worktreeId === FLOATING_TERMINAL_WORKTREE_ID
}
