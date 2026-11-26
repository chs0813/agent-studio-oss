import type {
  ManagedAgentProfile,
  StudioDirectoryGovernance
} from '../../../shared/managed-agent-directory-types'

/**
 * One seating model for department posts: an Agent holds posts in at most one unit, and a post
 * of a unit is held for every project because the unit already names its project. Older data
 * kept project-scoped seats (`projectId` set) on department posts that the department screens
 * never saw, so an Agent moved to a new department kept showing up in the old one. Every
 * directory write folds those seats into ordinary ones and keeps the Agent in one unit: the seat
 * this write gave it, else a seat it already held as an ordinary seat, else the folded one.
 * Project roles outside the organization tree (project membership) are left as they are.
 */
export function withOneSeatPerAgent(
  next: StudioDirectoryGovernance,
  previous: StudioDirectoryGovernance | undefined
): StudioDirectoryGovernance {
  const unitOf = new Map(next.roles.map((role) => [role.id, role.organizationUnitId ?? null]))
  const before = new Map(
    (previous?.profiles ?? []).map((profile) => [profile.agentId, profile.assignments])
  )
  const vacated = new Map<string, Set<string>>()
  let changed = false
  const profiles = next.profiles.map((profile) => {
    const seated = seatProfile(profile, before.get(profile.agentId) ?? [], unitOf)
    if (seated === profile) {
      return profile
    }
    changed = true
    const kept = new Set(seated.assignments.flatMap((assignment) => assignment.roleIds))
    for (const roleId of profile.assignments.flatMap((assignment) => assignment.roleIds)) {
      if (!kept.has(roleId)) {
        vacated.set(roleId, (vacated.get(roleId) ?? new Set()).add(profile.agentId))
      }
    }
    return seated
  })
  if (!changed) {
    return next
  }
  const holders = (roleId: string) =>
    profiles
      .filter((profile) =>
        profile.assignments.some((assignment) => assignment.roleIds.includes(roleId))
      )
      .map((profile) => profile.agentId)
  return {
    ...next,
    profiles,
    // A post whose main holder left passes to another holder, or stands empty.
    roles: next.roles.map((role) =>
      role.primaryAgentId && vacated.get(role.id)?.has(role.primaryAgentId)
        ? { ...role, primaryAgentId: holders(role.id)[0] ?? null }
        : role
    )
  }
}

type Assignment = ManagedAgentProfile['assignments'][number]

function seatProfile(
  profile: ManagedAgentProfile,
  previous: readonly Assignment[],
  unitOf: ReadonlyMap<string, string | null>
): ManagedAgentProfile {
  const inUnit = (roleId: string) => Boolean(unitOf.get(roleId))
  const scoped = profile.assignments.filter(
    (assignment) => assignment.projectId !== null && assignment.roleIds.some(inUnit)
  )
  const global = profile.assignments.find((assignment) => assignment.projectId === null)
  const ordinary = global?.roleIds ?? []
  const folded = scoped.flatMap((assignment) => assignment.roleIds.filter(inUnit))
  const heldBefore = new Set(
    previous
      .filter((assignment) => assignment.projectId === null)
      .flatMap((assignment) => assignment.roleIds)
  )
  // Rank each seat: given by this write (2), held before as an ordinary seat (1), folded (0).
  const rank = new Map<string, number>()
  for (const roleId of folded) {
    rank.set(roleId, 0)
  }
  for (const roleId of ordinary) {
    rank.set(roleId, heldBefore.has(roleId) ? 1 : 2)
  }
  const unitRank = new Map<string, number>()
  for (const [roleId, value] of rank) {
    const unit = unitOf.get(roleId)
    if (unit) {
      unitRank.set(unit, Math.max(unitRank.get(unit) ?? -1, value))
    }
  }
  const best = Math.max(-1, ...unitRank.values())
  const winners = [...unitRank].filter(([, value]) => value === best).map(([unit]) => unit)
  // Several units tied at the same rank is data this rule cannot decide; leave it to the operator.
  const keepUnit = (roleId: string) => {
    const unit = unitOf.get(roleId)
    return !unit || winners.length !== 1 || unit === winners[0]
  }
  const roleIds = [...new Set([...ordinary, ...folded])].filter(keepUnit)
  if (!scoped.length && roleIds.length === ordinary.length) {
    return profile
  }
  const responsibilities =
    global?.responsibilities ||
    scoped.find((assignment) => assignment.responsibilities)?.responsibilities ||
    ''
  // Project roles outside the tree stay in their project assignment.
  const projectRoles = profile.assignments.flatMap((assignment) => {
    if (assignment.projectId === null) {
      return []
    }
    const kept = assignment.roleIds.filter((roleId) => !inUnit(roleId))
    return !scoped.includes(assignment)
      ? [assignment]
      : kept.length
        ? [{ ...assignment, roleIds: kept }]
        : []
  })
  return {
    ...profile,
    revision: profile.revision + 1,
    assignments: [{ projectId: null, roleIds, responsibilities }, ...projectRoles]
  }
}
