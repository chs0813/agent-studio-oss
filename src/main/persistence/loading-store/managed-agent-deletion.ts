import type { ManagedAgentInstance } from '../../../shared/managed-agent-types'
import type { StudioDirectoryGovernance } from '../../../shared/managed-agent-directory-types'
import { withSeatLeads } from './managed-agent-seat-leads'

/**
 * What removing one Agent leaves behind in the directory. The profile and its appointments go with
 * the Agent; a post it led passes to the next seated Agent (or stays empty); its seat on the org
 * chart is freed and its reporting lines are dropped, because a line to a person who no longer
 * exists says nothing. Only a disabled Agent can be removed, so nothing new can be arriving for it.
 */
export function prepareManagedAgentDeletion(
  agentId: string,
  current: StudioDirectoryGovernance,
  instances: readonly ManagedAgentInstance[]
): { directory: StudioDirectoryGovernance; instances: ManagedAgentInstance[] } {
  const agent = instances.find((entry) => entry.id === agentId)
  if (!agent) {
    throw new Error('managed_agent_instance_not_found')
  }
  if (agent.disabled !== true) {
    throw new Error('managed_agent_delete_requires_disabled')
  }
  if (current.revision >= Number.MAX_SAFE_INTEGER) {
    throw new Error('managed_agent_directory_revision_exhausted')
  }
  const withoutProfile: StudioDirectoryGovernance = {
    ...current,
    revision: current.revision + 1,
    profiles: current.profiles.filter((profile) => profile.agentId !== agentId),
    organizationViews: current.organizationViews?.map((view) => ({
      ...view,
      positions: view.positions.map((position) =>
        position.agentId === agentId ? { ...position, agentId: null } : position
      ),
      relations: view.relations.filter(
        (relation) => relation.sourceAgentId !== agentId && relation.targetAgentId !== agentId
      )
    }))
  }
  return {
    directory: withSeatLeads(withoutProfile, agentId, []),
    instances: instances.filter((entry) => entry.id !== agentId)
  }
}
