import type { ManagedAgentInstance } from './managed-agent-types'

export const managedAgentNameKey = (name: string): string =>
  name.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase()

export function assertManagedAgentNameAvailable(
  agents: readonly ManagedAgentInstance[],
  incoming: Pick<ManagedAgentInstance, 'id' | 'displayName'>
): void {
  const existing = agents.find((agent) => agent.id === incoming.id)
  // Preserve legacy identities for metadata-only updates; explicit renames must pass the gate.
  if (existing?.displayName === incoming.displayName) {
    return
  }
  const key = managedAgentNameKey(incoming.displayName)
  if (!key || incoming.displayName.length > 80) {
    throw new Error('invalid_managed_agent_name')
  }
  if (
    agents.some(
      (agent) => agent.id !== incoming.id && managedAgentNameKey(agent.displayName) === key
    )
  ) {
    throw new Error('managed_agent_name_conflict')
  }
}

export function managedAgentNameConflicts(
  agents: readonly ManagedAgentInstance[]
): { nameKey: string; agentIds: string[] }[] {
  const groups = new Map<string, string[]>()
  for (const agent of agents) {
    const key = managedAgentNameKey(agent.displayName)
    groups.set(key, [...(groups.get(key) ?? []), agent.id])
  }
  return [...groups].flatMap(([nameKey, agentIds]) =>
    agentIds.length > 1 ? [{ nameKey, agentIds }] : []
  )
}
