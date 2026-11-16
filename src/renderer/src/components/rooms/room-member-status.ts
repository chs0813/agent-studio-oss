import type { AgentStatusEntry } from '../../../../shared/agent-status-types'
import type { ManagedAgentInstance } from '../../../../shared/managed-agent-types'
import {
  structuredAgentSessionPaneKey,
  structuredAgentSessionTabId
} from '../../../../shared/structured-agent-session-projection'
import { mapAgentStatusStateToVisualStatus, type AgentStateVisualStatus } from '@/lib/agent-status'

/**
 * Which pane key an Agent's status is filed under.
 *
 * Why this is a copy of a main-process pairing rather than a new rule: the execution host files
 * every hook report under `structuredAgentSessionPaneKey(structuredAgentSessionTabId(sessionId),
 * sessionId)` (`src/main/agent-hooks/server/server-ingest-structured.ts`). A reader that computed
 * the key any other way would look correct and silently find nothing, so this is the one join the
 * Room surface is allowed to perform, and it is kept in one place so both the header and the
 * timeline cannot disagree about it.
 *
 * Returns null for an Agent that has never reported a provider session — an Agent whose state
 * nobody has claimed, which is not the same as an Agent that is idle.
 */
export function roomMemberPaneKey(
  agent: Pick<ManagedAgentInstance, 'providerSession'>
): string | null {
  const sessionId = agent.providerSession?.id
  if (!sessionId) {
    return null
  }
  return structuredAgentSessionPaneKey(structuredAgentSessionTabId(sessionId), sessionId)
}

/**
 * The current state of each member, keyed by Agent id.
 *
 * A member is present in the result only when the host has actually reported something about it.
 * Absence means "no report", and callers must render that as nothing rather than as a state: the
 * status store deliberately clears nothing when contact is lost, so an Agent that has gone quiet
 * still holds its last state, and an Agent that was never observed holds none. Inventing an
 * "unknown" or "offline" dot here would assert something the host never said.
 *
 * The value type is the narrow visual vocabulary rather than the full dot vocabulary, because the
 * host's own states are the only thing this join can produce. Widening it would let a caller write
 * a branch for a state that can never arrive.
 */
export function buildRoomMemberStatusById(args: {
  agents: readonly Pick<ManagedAgentInstance, 'id' | 'providerSession'>[]
  statusByPaneKey: Readonly<Record<string, AgentStatusEntry | undefined>>
}): Map<string, AgentStateVisualStatus> {
  const byAgentId = new Map<string, AgentStateVisualStatus>()
  for (const agent of args.agents) {
    const paneKey = roomMemberPaneKey(agent)
    if (!paneKey) {
      continue
    }
    const entry = args.statusByPaneKey[paneKey]
    if (!entry) {
      continue
    }
    // Why the shared mapping rather than a local switch: the sidebar, the dashboard and the
    // command palette already agree that blocked and waiting both mean "needs attention". A
    // fourth opinion here would make the same Agent look differently-urgent in two places.
    byAgentId.set(agent.id, mapAgentStatusStateToVisualStatus(entry.state))
  }
  return byAgentId
}
