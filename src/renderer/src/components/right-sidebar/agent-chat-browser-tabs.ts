/** Pages whose `agentSessionId` is this chat. A chat with no session id lists none. */
export function browserTabsForAgentSession<T extends { agentSessionId?: string }>(
  tabs: readonly T[],
  chatSessionId: string | null | undefined
): T[] {
  if (!chatSessionId) {
    return []
  }
  return tabs.filter((tab) => tab.agentSessionId === chatSessionId)
}

/**
 * The chat's pages in every workspace. A chat outside every workspace is keyed to the floating
 * panel while its agent opens pages in the workspace it works in, so the chat's own key misses them.
 */
export function browserTabsForAgentSessionAnywhere<T extends { agentSessionId?: string }>(
  tabsByWorktree: Readonly<Record<string, readonly T[]>>,
  chatSessionId: string | null | undefined
): T[] {
  if (!chatSessionId) {
    return []
  }
  return Object.values(tabsByWorktree).flatMap((tabs) =>
    browserTabsForAgentSession(tabs, chatSessionId)
  )
}
