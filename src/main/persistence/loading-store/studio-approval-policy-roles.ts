import type { StudioDirectoryGovernance } from '../../../shared/managed-agent-directory-types'

/**
 * Approval rules follow their post: a rule whose post no longer exists is dropped with it.
 * Without this a removed post left its rule behind, and the next whole-policy save from the
 * department dialog or settings was refused as `managed_agent_role_not_found`.
 */
export function withoutRetiredRoleRules(
  directory: StudioDirectoryGovernance
): StudioDirectoryGovernance {
  const byRole = directory.approvalPolicy?.byRole
  if (!directory.approvalPolicy || !byRole) {
    return directory
  }
  const roleIds = new Set(directory.roles.map((role) => role.id))
  const kept = Object.entries(byRole).filter(([roleId]) => roleIds.has(roleId))
  if (kept.length === Object.keys(byRole).length) {
    return directory
  }
  return {
    ...directory,
    approvalPolicy: { ...directory.approvalPolicy, byRole: Object.fromEntries(kept) }
  }
}
