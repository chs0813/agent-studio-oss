import type {
  ManagedAgentDirectorySnapshot,
  ManagedAgentRole,
  ManagedAgentStructureWrite
} from '../../../../shared/managed-agent-directory-types'
import type {
  StudioApprovalPolicy,
  StudioApprovalRule
} from '../../../../shared/studio-approval-policy'

/**
 * A department's people as the operator sees them: a person and a level. Posts stay in the
 * directory as the storage of that level (the lead post is 经理, the others 员工) and are
 * created, reused and cleaned here so nobody edits them by hand.
 */
export type DepartmentLevel = 'manager' | 'staff'
export type DepartmentMember = { agentId: string; level: DepartmentLevel }
export type ManagerApprover = 'superior' | 'chief' | 'user'

export function seatsOf(snapshot: ManagedAgentDirectorySnapshot, roleId: string): string[] {
  return snapshot.profiles
    .filter((profile) =>
      profile.assignments.some(
        (assignment) => assignment.projectId === null && assignment.roleIds.includes(roleId)
      )
    )
    .map((profile) => profile.agentId)
}

function unitRoles(snapshot: ManagedAgentDirectorySnapshot, unitId: string): ManagedAgentRole[] {
  return snapshot.roles.filter((role) => role.organizationUnitId === unitId)
}

function leadRoleOf(
  snapshot: ManagedAgentDirectorySnapshot,
  unitId: string
): ManagedAgentRole | undefined {
  const unit = snapshot.organizationUnits?.find((entry) => entry.id === unitId)
  const roles = unitRoles(snapshot, unitId)
  return (
    roles.find((role) => role.id === unit?.leadRoleId) ??
    roles.find((role) => !roles.some((other) => other.id === role.managerRoleId))
  )
}

/** The department an Agent sits in (one Agent, one department), or null when unplaced. */
export function departmentOf(snapshot: ManagedAgentDirectorySnapshot, agentId: string) {
  const roleIds = new Set(
    snapshot.profiles
      .find((profile) => profile.agentId === agentId)
      ?.assignments.filter((assignment) => assignment.projectId === null)
      .flatMap((assignment) => assignment.roleIds) ?? []
  )
  const role = snapshot.roles.find((entry) => roleIds.has(entry.id) && entry.organizationUnitId)
  if (!role?.organizationUnitId) {
    return null
  }
  const lead = leadRoleOf(snapshot, role.organizationUnitId)
  const level: DepartmentLevel = lead && roleIds.has(lead.id) ? 'manager' : 'staff'
  return { unitId: role.organizationUnitId, level }
}

/** Every other unit where the Agent holds a post; older data may seat one Agent in several. */
export function otherDepartmentsOf(
  snapshot: ManagedAgentDirectorySnapshot,
  agentId: string,
  unitId: string
): string[] {
  const roleIds = new Set(
    snapshot.profiles
      .find((profile) => profile.agentId === agentId)
      ?.assignments.filter((assignment) => assignment.projectId === null)
      .flatMap((assignment) => assignment.roleIds) ?? []
  )
  const units = snapshot.roles.flatMap((role) =>
    roleIds.has(role.id) && role.organizationUnitId && role.organizationUnitId !== unitId
      ? [role.organizationUnitId]
      : []
  )
  return [...new Set(units)]
}

export function departmentMembers(
  snapshot: ManagedAgentDirectorySnapshot,
  unitId: string
): DepartmentMember[] {
  const lead = leadRoleOf(snapshot, unitId)
  const members = new Map<string, DepartmentLevel>()
  for (const agentId of lead ? seatsOf(snapshot, lead.id) : []) {
    members.set(agentId, 'manager')
  }
  for (const role of unitRoles(snapshot, unitId)) {
    for (const agentId of seatsOf(snapshot, role.id)) {
      if (!members.has(agentId)) {
        members.set(agentId, 'staff')
      }
    }
  }
  return [...members].map(([agentId, level]) => ({ agentId, level }))
}

/**
 * The structure write that seats exactly `members` in the unit: managers in its lead post,
 * staff in their current post there or the default staff post. Each member leaves every post
 * of another unit; a post that loses its lead seat drops it.
 */
export function placementWrite(
  snapshot: ManagedAgentDirectorySnapshot,
  unitId: string,
  members: readonly DepartmentMember[],
  names: { lead: string; staff: string },
  newId: () => string = () => `studio-post-${crypto.randomUUID()}`
): { write: ManagedAgentStructureWrite; leadRoleId: string; staffRoleIds: string[] } {
  const units = snapshot.organizationUnits ?? []
  const own = unitRoles(snapshot, unitId)
  const lead: ManagedAgentRole = leadRoleOf(snapshot, unitId) ?? {
    id: newId(),
    name: names.lead,
    responsibilities: '',
    organizationUnitId: unitId
  }
  const staffDefault: ManagedAgentRole = own.find((role) => role.id !== lead.id) ?? {
    id: newId(),
    name: names.staff,
    responsibilities: '',
    organizationUnitId: unitId,
    managerRoleId: lead.id
  }
  const placed = new Set(members.map((member) => member.agentId))
  const seats = new Map<string, string[]>()
  const seat = (roleId: string, agentId: string) =>
    seats.set(roleId, [...(seats.get(roleId) ?? []), agentId])
  for (const role of own) {
    seats.set(role.id, [])
  }
  seats.set(lead.id, [])
  for (const member of members) {
    if (member.level === 'manager') {
      seat(lead.id, member.agentId)
      continue
    }
    const current = own.find(
      (role) => role.id !== lead.id && seatsOf(snapshot, role.id).includes(member.agentId)
    )
    seat((current ?? staffDefault).id, member.agentId)
  }
  // One Agent, one department: leave posts elsewhere.
  for (const role of snapshot.roles) {
    if (role.organizationUnitId === unitId) {
      continue
    }
    const held = seatsOf(snapshot, role.id)
    if (held.some((agentId) => placed.has(agentId))) {
      seats.set(
        role.id,
        held.filter((agentId) => !placed.has(agentId))
      )
    }
  }
  const managers = seats.get(lead.id) ?? []
  const withNew = [
    ...snapshot.roles,
    ...(own.some((role) => role.id === lead.id) ? [] : [lead]),
    ...(own.some((role) => role.id === staffDefault.id) || !seats.get(staffDefault.id)?.length
      ? []
      : [staffDefault])
  ]
  const ownIds = new Set(
    withNew.filter((role) => role.organizationUnitId === unitId).map((r) => r.id)
  )
  const roles = withNew.map((role) => {
    const kept = seats.get(role.id)
    let next = role
    if (role.id === lead.id) {
      next = {
        ...role,
        primaryAgentId: managers.includes(role.primaryAgentId ?? '')
          ? role.primaryAgentId
          : (managers[0] ?? null)
      }
    } else if (ownIds.has(role.id) && !ownIds.has(role.managerRoleId ?? '')) {
      next = { ...role, managerRoleId: lead.id }
    }
    if (kept && next.primaryAgentId && !kept.includes(next.primaryAgentId)) {
      next = { ...next, primaryAgentId: kept[0] ?? null }
    }
    return next
  })
  const staffRoleIds = [...ownIds].filter((id) => id !== lead.id)
  return {
    leadRoleId: lead.id,
    staffRoleIds,
    write: {
      expectedRevision: snapshot.revision,
      organizationUnits: units.map((unit) =>
        unit.id === unitId ? { ...unit, leadRoleId: lead.id } : unit
      ),
      roles,
      structurePositions: snapshot.structurePositions ?? [],
      appointments: [...seats]
        .filter(([roleId]) => roles.some((role) => role.id === roleId))
        .map(([roleId, agentIds]) => ({ roleId, projectId: null, agentIds }))
    }
  }
}

export function managerApproverOf(
  policy: StudioApprovalPolicy | undefined,
  leadRoleId: string | undefined
): ManagerApprover {
  const rule = leadRoleId ? policy?.byRole?.[leadRoleId]?.permission : undefined
  if (rule?.mode === 'operator') {
    return 'user'
  }
  return rule?.mode === 'superior' && rule.approver === 'chief' ? 'chief' : 'superior'
}

const STAFF_RULE: StudioApprovalRule = { mode: 'superior', approver: 'superior' }

/** 员工 are always approved by their manager; the manager's approver is the operator's pick. */
export function departmentApprovalPolicy(
  policy: StudioApprovalPolicy | undefined,
  leadRoleId: string,
  staffRoleIds: readonly string[],
  approver: ManagerApprover
): StudioApprovalPolicy {
  const base = policy ?? { schemaVersion: 1 as const, global: {} }
  const lead: StudioApprovalRule =
    approver === 'user'
      ? { mode: 'operator' }
      : { mode: 'superior', approver: approver === 'chief' ? 'chief' : 'superior' }
  const byRole = { ...base.byRole }
  byRole[leadRoleId] = { ...byRole[leadRoleId], permission: lead }
  for (const roleId of staffRoleIds) {
    byRole[roleId] = { ...byRole[roleId], permission: STAFF_RULE }
  }
  return { ...base, byRole }
}
