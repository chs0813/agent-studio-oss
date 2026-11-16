import type {
  ManagedAgentDirectorySnapshot,
  ManagedAgentStructureWrite
} from '../../../../shared/managed-agent-directory-types'

export function structureRestoreWrite(
  target: ManagedAgentDirectorySnapshot,
  current: ManagedAgentDirectorySnapshot
): ManagedAgentStructureWrite {
  const candidates = (snapshot: ManagedAgentDirectorySnapshot, roleId: string) =>
    snapshot.profiles
      .filter((profile) =>
        profile.assignments.some(
          (assignment) => assignment.projectId === null && assignment.roleIds.includes(roleId)
        )
      )
      .map((profile) => profile.agentId)
      .sort()
  const roleIds = new Set([...target.roles, ...current.roles].map((role) => role.id))
  return {
    expectedRevision: current.revision,
    organizationUnits: target.organizationUnits ?? [],
    roles: target.roles,
    structurePositions: target.structurePositions ?? [],
    appointments: [...roleIds].flatMap((roleId) => {
      const agentIds = candidates(target, roleId)
      return JSON.stringify(agentIds) === JSON.stringify(candidates(current, roleId))
        ? []
        : [{ roleId, projectId: null, agentIds }]
    })
  }
}
