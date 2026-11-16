import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import type { StudioUsageAttribution } from '../../shared/studio-usage'
import type { ClaudeUsageRange } from '../../shared/claude-usage-types'
import type { RoomV2Repository } from '../room-v2/room-v2-repository'
import { getUsageRangeCutoff } from '../usage/usage-calendar-range'
import { privateSessionBinding } from '../studio-staffing/studio-model-tier-sessions'

export function studioUsageAttributions(
  repository: Pick<RoomV2Repository, 'readUsageSessions' | 'listRooms'> | null,
  agents: readonly ManagedAgentInstance[],
  range: ClaudeUsageRange
): { items: StudioUsageAttribution[]; truncated: boolean } {
  const registered = new Map(
    agents.filter((agent) => agent.system === 'claude').map((agent) => [agent.id, agent])
  )
  const items: StudioUsageAttribution[] = []
  const cutoff = getUsageRangeCutoff(range)
  const links = repository?.readUsageSessions(
    cutoff ? new Date(`${cutoff}T00:00:00`).toISOString() : ''
  )
  const rooms = new Map(repository?.listRooms().map((room) => [room.id, room]) ?? [])
  for (const link of links?.rows ?? []) {
    const agent = registered.get(link.agentId)
    const room = rooms.get(link.roomId)
    if (agent && room) {
      items.push({ ...link, agentName: agent.displayName, roomTitle: room.title })
    }
  }
  for (const agent of registered.values()) {
    const binding = privateSessionBinding(agent)
    if (binding) {
      items.push({
        sessionId: binding.sessionId,
        agentId: agent.id,
        agentName: agent.displayName,
        roomId: null,
        roomTitle: null
      })
    }
  }
  return { items, truncated: links?.truncated ?? false }
}
