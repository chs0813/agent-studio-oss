type UnifiedTabRef = {
  id: string
  entityId: string
  contentType: string
  groupId: string
}

type TerminalTabRef = {
  id: string
  initialProviderSession?: { id?: string }
}

type GroupRef = { id: string }

export type AgentBrowserTabCreateState = {
  browserTabsByWorktree: Record<string, readonly { id: string; agentSessionId?: string }[]>
  unifiedTabsByWorktree: Record<string, readonly UnifiedTabRef[]>
  tabsByWorktree: Record<string, readonly TerminalTabRef[]>
  activeGroupIdByWorktree: Record<string, string | undefined>
  groupsByWorktree: Record<string, readonly GroupRef[]>
}

/** Where an agent page opens. Absent until the create names a chat, so today's IPC is unchanged. */
export type AgentBrowserTabCreateOptions = {
  activate: false
  agentSessionId: string
  /**
   * The group the page joins: the one this chat's pages already use, else the chat's own group.
   * Why never a split: the page is shown in the chat side panel, so carving a narrow pane out of
   * the workspace only leaves a second, cramped copy of it there.
   */
  targetGroupId?: string
}

export function agentBrowserTabCreateOptions(
  state: AgentBrowserTabCreateState,
  worktreeId: string,
  agentSessionId: string | undefined
): AgentBrowserTabCreateOptions | null {
  if (!agentSessionId) {
    return null
  }
  const owned = (state.browserTabsByWorktree[worktreeId] ?? []).find(
    (tab) => tab.agentSessionId === agentSessionId
  )
  const pane = owned
    ? (state.unifiedTabsByWorktree[worktreeId] ?? []).find(
        (tab) => tab.contentType === 'browser' && tab.entityId === owned.id
      )
    : undefined
  if (pane) {
    return { activate: false, agentSessionId, targetGroupId: pane.groupId }
  }
  const groupId = chatGroupId(state, worktreeId, agentSessionId)
  return groupId
    ? { activate: false, agentSessionId, targetGroupId: groupId }
    : { activate: false, agentSessionId }
}

function chatGroupId(
  state: AgentBrowserTabCreateState,
  worktreeId: string,
  agentSessionId: string
): string | null {
  const terminal = (state.tabsByWorktree[worktreeId] ?? []).find(
    (tab) => tab.initialProviderSession?.id === agentSessionId
  )
  if (terminal) {
    const unified = (state.unifiedTabsByWorktree[worktreeId] ?? []).find(
      (tab) => tab.id === terminal.id || tab.entityId === terminal.id
    )
    if (unified) {
      return unified.groupId
    }
  }
  const groups = state.groupsByWorktree[worktreeId] ?? []
  const active = state.activeGroupIdByWorktree[worktreeId]
  if (active && groups.some((group) => group.id === active)) {
    return active
  }
  return groups[0]?.id ?? null
}
