import type { useAppStore } from '../../store'
import { getTerminalTabOwnerWorktreeId } from '../../store/slices/terminal-tab-owner-index'

export function nativeChatWorkspaceId(
  state: Pick<ReturnType<typeof useAppStore.getState>, 'agentChatSession' | 'tabsByWorktree'>,
  tabId: string
): string | null {
  return state.agentChatSession?.id === tabId
    ? state.agentChatSession.worktreeId
    : getTerminalTabOwnerWorktreeId(state.tabsByWorktree ?? {}, tabId)
}
