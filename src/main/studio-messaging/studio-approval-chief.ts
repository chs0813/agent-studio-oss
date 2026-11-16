import {
  resolveStudioOrganizationRole,
  type StudioOrganizationSnapshot
} from '../../shared/studio-organization-read'

const STAFFING_KINDS: ReadonlySet<string> = new Set(['hiring', 'organization'])

/**
 * Who decides a staffing request whose requester has no reachable superior: the 总管 (user
 * decision 2026-11-03). Only the 总管's own requests reach the user; other kinds keep the
 * original fallback.
 */
export function staffingFallbackApprover(
  snapshot: StudioOrganizationSnapshot,
  kind: string,
  projectId: string | null
): string | null {
  if (!STAFFING_KINDS.has(kind)) {
    return null
  }
  const roleId = snapshot.organizationUnits.find(
    (unit) => unit.kind === 'group' && unit.parentId === null
  )?.leadRoleId
  if (!roleId) {
    return null
  }
  const holder = resolveStudioOrganizationRole(snapshot, { roleId, projectId })
  return holder.ok ? holder.agentId : null
}
