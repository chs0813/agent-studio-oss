import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import type { UsageMeasurementRow } from '../../shared/session-usage-measurements'
import type { RoomV2Repository } from '../room-v2/room-v2-repository'
import { privateSessionBinding } from '../studio-staffing/studio-model-tier-sessions'

export function studioSessionUsageLabels(
  repository: Pick<RoomV2Repository, 'readUsageSessions' | 'listRooms'> | null,
  agents: readonly ManagedAgentInstance[],
  since: string
): UsageMeasurementRow[] {
  const registered = new Map(agents.map((agent) => [agent.id, agent]))
  const rooms = new Map(repository?.listRooms().map((room) => [room.id, room]) ?? [])
  const rows: UsageMeasurementRow[] = []
  for (const link of repository?.readUsageSessions(since, true).rows ?? []) {
    const agent = registered.get(link.agentId)
    const room = rooms.get(link.roomId)
    if (!agent || !room) {
      continue
    }
    rows.push({
      ...link,
      agentName: agent.displayName,
      system: agent.system,
      kind: room.kind === 'task' ? 'ticket' : room.kind === 'direct' ? 'private' : 'room',
      label: room.title,
      usage: null
    })
  }
  for (const agent of agents) {
    const binding = privateSessionBinding(agent)
    if (binding) {
      rows.push({
        agentId: agent.id,
        agentName: agent.displayName,
        system: agent.system,
        sessionId: binding.sessionId,
        kind: 'private',
        label: '私聊',
        usage: null
      })
    }
    // Systems without a session still need an explicit coverage row.
    else if (agent.system !== 'claude' && agent.system !== 'codex') {
      rows.push({
        agentId: agent.id,
        agentName: agent.displayName,
        system: agent.system,
        sessionId: '',
        kind: 'private',
        label: '私聊',
        usage: null
      })
    }
  }
  const seen = new Set<string>()
  return rows.filter((row) => {
    const key = JSON.stringify([row.agentId, row.system, row.sessionId, row.kind, row.label])
    if (seen.has(key)) {
      return false
    }
    seen.add(key)
    return true
  })
}
