import type { ManagedAgentInstance } from '../../shared/managed-agent-types'

/**
 * Resolve the agents a Room mutation names, failing closed on any that is gone.
 *
 * Why this is its own module: a member mutation names agent ids, and the registry is the only
 * place that knows whether one still exists. Keeping the lookup here means the product service
 * never has to decide what an unknown member means — it just gets the instances or a refusal.
 */
export function resolveRoomMemberAgents(
  listAgents: () => readonly ManagedAgentInstance[],
  agentIds: readonly string[]
): ManagedAgentInstance[] {
  const byId = new Map(listAgents().map((agent) => [agent.id, agent]))
  return agentIds.map((agentId) => {
    const agent = byId.get(agentId)
    if (!agent) {
      throw new Error('room_member_agent_not_found')
    }
    return agent
  })
}
