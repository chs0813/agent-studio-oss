/** Renderer payload for `browser:requestTabCreate`. `agentSessionId` is B1-1's contract. */
export type BrowserTabCreateRequest = {
  requestId: string
  url: string
  worktreeId?: string
  browserPageId?: string
  sessionProfileId?: string | null
  sessionPartition?: string
  activate?: boolean
  /** The chat that asked, equal to the injected `ORCA_AGENT_SESSION_ID`. */
  agentSessionId?: string
}
