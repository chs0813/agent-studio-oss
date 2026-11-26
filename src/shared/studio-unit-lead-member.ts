/** The slice of the organization directory needed to tell a unit's manager from its members. */
export type UnitLeadMemberDirectory = {
  organizationUnits?: readonly {
    id: string
    kind: string
    projectId?: string | null
    leadRoleId?: string | null
  }[]
  roles: readonly { id: string; organizationUnitId?: string | null }[]
  profiles: readonly { agentId: string; assignments: readonly { roleIds: readonly string[] }[] }[]
}

/**
 * True when one Agent holds a unit's lead post and the other holds a post in that same unit, in
 * either order. Groups have no reporting line; `projectOnly` limits it to project units.
 */
export function isUnitLeadMemberPair(
  directory: UnitLeadMemberDirectory,
  leftAgentId: string,
  rightAgentId: string,
  options: { projectOnly?: boolean } = {}
): boolean {
  if (leftAgentId === rightAgentId) {
    return false
  }
  const rolesOf = (agentId: string): Set<string> =>
    new Set(
      directory.profiles
        .find((row) => row.agentId === agentId)
        ?.assignments.flatMap((assignment) => assignment.roleIds) ?? []
    )
  const left = rolesOf(leftAgentId)
  const right = rolesOf(rightAgentId)
  return (directory.organizationUnits ?? []).some((unit) => {
    const leadRoleId = unit.leadRoleId
    if (unit.kind === 'group' || !leadRoleId || (options.projectOnly && !unit.projectId)) {
      return false
    }
    const memberRoles = directory.roles
      .filter((role) => role.organizationUnitId === unit.id)
      .map((role) => role.id)
    const member = (roles: Set<string>): boolean => memberRoles.some((id) => roles.has(id))
    return (left.has(leadRoleId) && member(right)) || (right.has(leadRoleId) && member(left))
  })
}
