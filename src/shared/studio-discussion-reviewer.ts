import {
  resolveStudioOrganizationRole,
  type StudioOrganizationSnapshot
} from './studio-organization-read'

/** A unique configured superior owns the decision; absent, ambiguous or chief roles defer to the user. */
export function discussionReviewer(
  snapshot: StudioOrganizationSnapshot,
  moderatorId: string
): string | null {
  const moderator = snapshot.agents.find(
    (agent) => agent.agentId === moderatorId && !agent.disabled
  )
  if (!moderator) {
    return null
  }
  const held = new Set(moderator.assignments.flatMap((assignment) => assignment.roleIds))
  const chief = snapshot.organizationUnits.find(
    (unit) => unit.kind === 'group' && unit.parentId === null
  )?.leadRoleId
  if (chief && held.has(chief)) {
    return null
  }
  const candidates = new Set<string>()
  for (const assignment of moderator.assignments) {
    for (const id of assignment.roleIds) {
      const role = snapshot.roles.find((entry) => entry.id === id)
      const unit = snapshot.organizationUnits.find((entry) => entry.id === role?.organizationUnitId)
      const lead =
        unit?.leadRoleId === id
          ? snapshot.organizationUnits.find((entry) => entry.id === unit.parentId)?.leadRoleId
          : unit?.leadRoleId
      const manager = role?.managerRoleId ?? lead
      if (!manager || held.has(manager)) {
        return null
      }
      const resolved = resolveStudioOrganizationRole(snapshot, {
        roleId: manager,
        projectId: assignment.projectId
      })
      if (!resolved.ok || resolved.agentId === moderatorId) {
        return null
      }
      candidates.add(resolved.agentId)
    }
  }
  return candidates.size === 1 ? ([...candidates][0] ?? null) : null
}
