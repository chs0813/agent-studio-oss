import { parseOrcaBrowserCommand } from '../../../../shared/orca-browser-cli-commands'
import { toolInputCommand } from '../../../../shared/native-chat-tool-summary'

export type AgentSessionBrowserWorkspace = {
  id: string
  agentSessionId?: string
  activePageId?: string | null
  createdAt: number
}

/** The last `--page` a run named. Earlier flags do not override a later call. */
export function namedOrcaBrowserPageId(calls: readonly { input?: unknown }[]): string | null {
  let pageId: string | null = null
  for (const call of calls) {
    const command = toolInputCommand(call.input)
    const parsed = command === null ? null : parseOrcaBrowserCommand(command)
    if (parsed?.pageId) {
      pageId = parsed.pageId
    }
  }
  return pageId
}

/** The newest page this chat opened, when the run itself named none. */
export function newestAgentSessionBrowserPage(
  workspaces: readonly AgentSessionBrowserWorkspace[],
  chatSessionId: string | null | undefined
): AgentSessionBrowserWorkspace | null {
  if (!chatSessionId) {
    return null
  }
  let best: AgentSessionBrowserWorkspace | null = null
  for (const workspace of workspaces) {
    if (workspace.agentSessionId !== chatSessionId || !workspace.activePageId) {
      continue
    }
    if (!best || workspace.createdAt >= best.createdAt) {
      best = workspace
    }
  }
  return best
}
