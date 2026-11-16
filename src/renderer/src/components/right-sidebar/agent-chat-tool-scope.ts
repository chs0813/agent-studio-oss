import { isAgentChatSurface } from '../../../../shared/ui-chrome-types'
import type { TerminalTab } from '../../../../shared/terminal-tab-types'
import { FLOATING_TERMINAL_WORKTREE_ID } from '../../../../shared/constants'
import { getTerminalTabOwnerWorktreeId } from '@/store/slices/terminal-tab-owner-index'
import type { AppState } from '@/store/types'

type ScopeTab = Pick<TerminalTab, 'id' | 'worktreeId' | 'forceHostRuntime'>

export function hasCurrentBusinessToolContext(
  state: Pick<
    AppState,
    | 'activeView'
    | 'activeProjectExtension'
    | 'agentChatTabId'
    | 'agentChatSession'
    | 'activeTabId'
    | 'activeWorktreeId'
    | 'tabsByWorktree'
    | 'getKnownWorktreeById'
  >
): boolean {
  if (state.activeView === 'workflow' || state.activeProjectExtension === 'rooms') {
    return false
  }
  if (!isAgentChatSurface(state.activeProjectExtension)) {
    return true
  }
  const session = state.agentChatSession
  if (session) {
    // A chat shown without a terminal tab carries its workspace on its own record.
    return (
      session.worktreeId === state.activeWorktreeId &&
      session.worktreeId !== FLOATING_TERMINAL_WORKTREE_ID &&
      Boolean(state.getKnownWorktreeById(session.worktreeId))
    )
  }
  const workspaceId = resolveAgentChatToolWorkspace({
    selectedTabId: state.agentChatTabId,
    activeTabId: state.activeTabId,
    activeWorktreeId: state.activeWorktreeId,
    tabsByWorktree: state.tabsByWorktree
  })
  return workspaceId !== null && Boolean(state.getKnownWorktreeById(workspaceId))
}

export function resolveAgentChatToolWorkspace(args: {
  selectedTabId: string | null
  activeTabId: string | null
  activeWorktreeId: string | null
  tabsByWorktree: Record<string, readonly ScopeTab[]>
}): string | null {
  const { selectedTabId, activeTabId, activeWorktreeId, tabsByWorktree } = args
  if (
    !selectedTabId ||
    selectedTabId !== activeTabId ||
    !activeWorktreeId ||
    activeWorktreeId === FLOATING_TERMINAL_WORKTREE_ID
  ) {
    return null
  }
  const owner = getTerminalTabOwnerWorktreeId(tabsByWorktree, selectedTabId)
  if (owner !== activeWorktreeId) {
    return null
  }
  const tab = tabsByWorktree[owner]?.find((item) => item.id === selectedTabId)
  return tab && tab.worktreeId === owner && !tab.forceHostRuntime ? owner : null
}
