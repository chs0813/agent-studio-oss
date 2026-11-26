// Main owns which pages an agent drives and where it is about to act; renderers only draw it.

export const BROWSER_AGENT_ACTIVITY_CHANNEL = 'browser:agentActivity'
export const BROWSER_AGENT_CURSOR_CHANNEL = 'browser:agentCursor'
export const BROWSER_AGENT_CURSOR_ARRIVED_CHANNEL = 'browser:agentCursorArrived'
/** Renderer asks main to take a page over from its agent ({ held: true }) or hand it back. */
export const BROWSER_USER_CONTROL_CHANNEL = 'browser:setUserControl'

export type BrowserAgentActivityEvent = {
  browserPageId: string
  worktreeId: string | null
  active: boolean
  /** Set while an SSH host's orca CLI drives the page through the desktop browser bridge. */
  controllerHostLabel?: string
  /** The chat whose agent sent the command. Equals the injected ORCA_AGENT_SESSION_ID. */
  agentSessionId?: string
}

/** Where the agent is about to act, in the page's CSS px. */
export type BrowserAgentCursorEvent = {
  browserPageId: string
  sequence: number
  x: number
  y: number
  viewportWidth: number
  viewportHeight: number
  /** A press follows at this point. */
  press: boolean
  /** Main waits for the arrived channel with this sequence before acting. */
  awaitsArrival: boolean
}
