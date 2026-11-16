import type { StudioOrganizationSnapshot } from '../../shared/studio-organization-read'

/**
 * What an Agent may change in the organization: the 总管 (lead of the top-level group) the whole
 * tree; any other unit lead their own unit and the units under it. The think tank is an adviser
 * and governs only its own unit. Reporting lines grant nothing outside this.
 */
export type StudioJurisdiction = {
  agentId: string
  chief: boolean
  unitIds: ReadonlySet<string>
}

export function studioJurisdiction(
  snapshot: StudioOrganizationSnapshot,
  agentId: string
): StudioJurisdiction {
  const agent = snapshot.agents.find((entry) => entry.agentId === agentId && !entry.disabled)
  // Organization tools change the whole organization, so only a standing held outside any single
  // project counts; a post held in one project never widens into organization-wide authority.
  const posts = new Set(
    agent?.assignments.filter((entry) => entry.projectId === null).flatMap((e) => e.roleIds) ?? []
  )
  const led = snapshot.organizationUnits.filter(
    (unit) => unit.leadRoleId && posts.has(unit.leadRoleId)
  )
  const chief = led.some((unit) => unit.kind === 'group' && unit.parentId === null)
  const unitIds = new Set<string>()
  const queue = chief ? snapshot.organizationUnits.map((unit) => unit.id) : led.map((u) => u.id)
  const adviser = new Set(
    chief ? [] : led.filter((unit) => unit.function === 'think_tank').map((unit) => unit.id)
  )
  for (let id = queue.pop(); id !== undefined; id = queue.pop()) {
    if (unitIds.has(id)) {
      continue
    }
    unitIds.add(id)
    if (adviser.has(id)) {
      continue
    }
    for (const child of snapshot.organizationUnits) {
      if (child.parentId === id) {
        queue.push(child.id)
      }
    }
  }
  return { agentId, chief, unitIds }
}

/** The unit a post belongs to, or null for a post outside every unit. */
function unitOfPost(snapshot: StudioOrganizationSnapshot, roleId: string): string | null {
  return snapshot.roles.find((role) => role.id === roleId)?.organizationUnitId ?? null
}

export function governsPost(
  snapshot: StudioOrganizationSnapshot,
  jurisdiction: StudioJurisdiction,
  roleId: string
): boolean {
  if (jurisdiction.chief) {
    return snapshot.roles.some((role) => role.id === roleId)
  }
  const unitId = unitOfPost(snapshot, roleId)
  return !!unitId && jurisdiction.unitIds.has(unitId)
}

/**
 * Refuse a change that raises the caller's own standing (their own post or tier). The 总管 has
 * nobody above them in the organization, so their own change is the user's to decide.
 */
export function refuseSelfElevation(jurisdiction: StudioJurisdiction, targetAgentId: string): void {
  if (targetAgentId !== jurisdiction.agentId) {
    return
  }
  throw new Error(jurisdiction.chief ? 'studio_reserved_for_user' : 'studio_self_elevation_denied')
}

export function requirePostInJurisdiction(
  snapshot: StudioOrganizationSnapshot,
  jurisdiction: StudioJurisdiction,
  roleId: string
): void {
  if (!governsPost(snapshot, jurisdiction, roleId)) {
    throw new Error('studio_outside_jurisdiction')
  }
}

export function requireUnitInJurisdiction(jurisdiction: StudioJurisdiction, unitId: string): void {
  if (!jurisdiction.unitIds.has(unitId)) {
    throw new Error('studio_outside_jurisdiction')
  }
}
