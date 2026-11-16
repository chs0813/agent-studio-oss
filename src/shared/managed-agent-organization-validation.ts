import type { ManagedAgentInstance } from './managed-agent-types'
import type { StudioDirectoryGovernance } from './managed-agent-directory-types'
import type { ManagedAgentOrganizationView } from './managed-agent-organization-types'

export function organizationProjectMembers(
  instances: readonly ManagedAgentInstance[],
  directory: StudioDirectoryGovernance,
  projectId: string | null
) {
  const profiles = new Map(directory.profiles.map((profile) => [profile.agentId, profile]))
  return instances.filter((instance) => {
    const assignments = profiles.get(instance.id)?.assignments ?? []
    return projectId === null
      ? !assignments.some((assignment) => assignment.projectId !== null)
      : assignments.some((assignment) => assignment.projectId === projectId)
  })
}

export function assertOrganizationRelations(
  view: ManagedAgentOrganizationView,
  members: ReadonlySet<string>
) {
  const activePairs = new Set<string>()
  const managers = new Map<string, string>()
  if (new Set(view.relations.map((relation) => relation.id)).size !== view.relations.length) {
    throw new Error('managed_agent_organization_duplicate_relation')
  }
  for (const relation of view.relations) {
    if (relation.sourceAgentId === relation.targetAgentId) {
      throw new Error('managed_agent_organization_self_relation')
    }
    if (!relation.active) {
      continue
    }
    if (!members.has(relation.sourceAgentId) || !members.has(relation.targetAgentId)) {
      throw new Error('managed_agent_organization_member_not_found')
    }
    const pair =
      relation.kind === 'collaborates-with'
        ? [relation.sourceAgentId, relation.targetAgentId].sort()
        : [relation.sourceAgentId, relation.targetAgentId]
    const key = JSON.stringify([relation.kind, ...pair])
    if (activePairs.has(key)) {
      throw new Error('managed_agent_organization_duplicate_relation')
    }
    activePairs.add(key)
    if (relation.kind === 'reports-to') {
      if (managers.has(relation.sourceAgentId)) {
        throw new Error('managed_agent_organization_multiple_managers')
      }
      managers.set(relation.sourceAgentId, relation.targetAgentId)
    }
  }
  for (const source of managers.keys()) {
    const visited = new Set<string>()
    let current: string | undefined = source
    while (current !== undefined) {
      if (visited.has(current)) {
        throw new Error('managed_agent_organization_management_cycle')
      }
      visited.add(current)
      current = managers.get(current)
    }
  }
}

export function assertOrganizationViewShape(view: ManagedAgentOrganizationView) {
  if (
    new Set(view.positions.map((position) => position.agentId)).size !== view.positions.length ||
    new Set(view.relations.map((relation) => relation.id)).size !== view.relations.length
  ) {
    throw new Error('managed_agent_organization_duplicate_reference')
  }
}
