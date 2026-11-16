import type { AgentInstanceEntry } from './agent-instance-projection'
import { isAgentSessionArchived } from './agent-session-archive'

/** The archive key of a whole Agent row, kept in the same set as archived session keys. */
export function agentRowArchiveKey(agent: AgentInstanceEntry): string {
  return `agent:${agent.managed?.id ?? agent.id}`
}

/**
 * The Agent list split the way it is shown: rows in use on top, archived rows under the list's
 * one 「已歸檔」 entry. A row is archived when the row itself was archived, or when every session it
 * has was. Test conversations are ordinary rows; they are archived like any other.
 */
export function splitAgentInstancesByArchive(args: {
  agents: AgentInstanceEntry[]
  archivedKeys: ReadonlySet<string>
  sortByName: boolean
}): { active: AgentInstanceEntry[]; archived: AgentInstanceEntry[] } {
  const active: AgentInstanceEntry[] = []
  const archived: AgentInstanceEntry[] = []
  for (const agent of args.agents) {
    const sessions = agent.sessions.filter(
      (session) => !isAgentSessionArchived(session, args.archivedKeys)
    )
    if (
      args.archivedKeys.has(agentRowArchiveKey(agent)) ||
      (agent.sessions.length > 0 && sessions.length === 0)
    ) {
      archived.push(agent)
      continue
    }
    active.push({
      ...agent,
      sessions,
      historyEntry:
        agent.historyEntry && sessions.some((session) => session.id === agent.historyEntry?.id)
          ? agent.historyEntry
          : (sessions[0] ?? null)
    })
  }
  const order = (list: AgentInstanceEntry[]) =>
    args.sortByName ? list.sort((left, right) => left.title.localeCompare(right.title)) : list
  return { active: order(active), archived: order(archived) }
}
