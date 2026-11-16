import type { TuiAgent } from '../../../../shared/tui-agent'
import type { SessionAgent } from '../../../../shared/session-agent'
import { isTuiAgent } from '../../../../shared/tui-agent-config'

type PaneKeyboardProtocolStartup = {
  launchAgent?: TuiAgent
}

/** Resolves only the agent owned by the startup payload for the pane being created. */
export function resolvePaneKeyboardProtocolAgent(
  startup: PaneKeyboardProtocolStartup | null | undefined,
  tabLaunchAgent?: SessionAgent | null
): TuiAgent | null {
  if (startup === undefined) {
    return isTuiAgent(tabLaunchAgent) ? tabLaunchAgent : null
  }
  return startup?.launchAgent ?? null
}
