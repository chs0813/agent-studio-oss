import { isAgentChatSurface } from '../../../../shared/ui-chrome-types'
import type { AppState } from '@/store/types'
import { getTerminalTabOwnerWorktreeId } from '@/store/slices/terminal-tab-owner-index'

/** The chat the right sidebar describes, or null when the selection is stale or inconsistent. */
export function selectAgentChatContextTab(
  state: Pick<
    AppState,
    | 'activeProjectExtension'
    | 'agentChatTabId'
    | 'agentChatSession'
    | 'activeTabId'
    | 'activeWorktreeId'
    | 'tabsByWorktree'
  >
) {
  if (isAgentChatSurface(state.activeProjectExtension) && state.agentChatSession) {
    return state.agentChatSession
  }
  const id = state.agentChatTabId
  if (!isAgentChatSurface(state.activeProjectExtension) || !id || id !== state.activeTabId) {
    return null
  }
  const owner = getTerminalTabOwnerWorktreeId(state.tabsByWorktree, id)
  if (!owner || owner !== state.activeWorktreeId) {
    return null
  }
  return (
    state.tabsByWorktree[owner]?.find((tab) => tab.id === id && tab.worktreeId === owner) ?? null
  )
}

/**
 * Where a browser page opened without a named workspace goes. An Agent working outside every
 * workspace names none; while its conversation is on screen the page belongs with that
 * conversation (and its sidebar), not with the workspace last shown behind it.
 */
export function browserTabCreateWorktreeId(
  state: Parameters<typeof selectAgentChatContextTab>[0],
  requested: string | null | undefined
): string | null {
  return requested || selectAgentChatContextTab(state)?.worktreeId || state.activeWorktreeId
}
