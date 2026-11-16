import type {
  ManagedAgentAssignment,
  StudioDirectoryGovernance
} from '../../../shared/managed-agent-directory-types'

/**
 * Keeps each post's lead in step with one Agent's seats: the first Agent seated in a post leads it
 * (a squad needs a lead to receive work before members are added), and when the lead leaves, the
 * next seated Agent takes over so the squad can still receive work. Only organization-wide seats
 * (no project) count, matching the org chart.
 */
export function withSeatLeads(
  next: StudioDirectoryGovernance,
  agentId: string,
  assignments: readonly ManagedAgentAssignment[]
): StudioDirectoryGovernance {
  const groupSeats = (list: readonly ManagedAgentAssignment[]) =>
    list.filter((entry) => entry.projectId === null).flatMap((entry) => entry.roleIds)
  const seated = new Set(groupSeats(assignments))
  const successor = (roleId: string) =>
    next.profiles.find(
      (profile) => profile.agentId !== agentId && groupSeats(profile.assignments).includes(roleId)
    )?.agentId ?? null
  return {
    ...next,
    roles: next.roles.map((role) => {
      if (seated.has(role.id) && !role.primaryAgentId) {
        return { ...role, primaryAgentId: agentId }
      }
      if (!seated.has(role.id) && role.primaryAgentId === agentId) {
        return { ...role, primaryAgentId: successor(role.id) }
      }
      return role
    })
  }
}
