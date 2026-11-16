import {
  resolveStudioOrganizationRole,
  type StudioOrganizationReader
} from '../../shared/studio-organization-read'

/** Resolve the current department lead through the original organization owner, never a cached title. */
export function roomBriefResponsibleReader(read?: StudioOrganizationReader) {
  return (roomId: string, agentId: string): boolean => {
    if (!read) {
      return false
    }
    const snapshot = read()
    return snapshot.organizationUnits.some((unit) => {
      if (unit.roomId !== roomId || !unit.leadRoleId) {
        return false
      }
      const resolved = resolveStudioOrganizationRole(snapshot, {
        roleId: unit.leadRoleId,
        projectId: unit.projectId ?? null
      })
      return resolved.ok && resolved.agentId === agentId
    })
  }
}
