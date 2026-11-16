import type { ManagedAgentDirectorySnapshot } from '../../../../shared/managed-agent-directory-types'

export type AgentChatPosition = {
  roleId: string
  name: string
  unit: string | null
  lead: boolean
  reportsTo: string | null
}

/** Every position the Agent holds, group or project scope, lead first. */
export function agentChatPositions(
  snapshot: ManagedAgentDirectorySnapshot | null,
  agentId: string | undefined
): AgentChatPosition[] {
  if (!snapshot || !agentId) {
    return []
  }
  const roleIds = new Set(
    snapshot.profiles
      .find((profile) => profile.agentId === agentId)
      ?.assignments.flatMap((assignment) => assignment.roleIds) ?? []
  )
  const units = new Map((snapshot.organizationUnits ?? []).map((unit) => [unit.id, unit.name]))
  const roles = new Map(snapshot.roles.map((role) => [role.id, role]))
  return snapshot.roles
    .filter((role) => roleIds.has(role.id) || role.primaryAgentId === agentId)
    .map((role) => ({
      roleId: role.id,
      name: role.name,
      unit: role.organizationUnitId ? (units.get(role.organizationUnitId) ?? null) : null,
      lead: role.primaryAgentId === agentId,
      reportsTo: role.managerRoleId ? (roles.get(role.managerRoleId)?.name ?? null) : null
    }))
    .sort((a, b) => Number(b.lead) - Number(a.lead))
}
