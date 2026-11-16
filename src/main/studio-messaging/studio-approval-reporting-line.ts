import {
  resolveStudioOrganizationRole,
  type StudioOrganizationSnapshot
} from '../../shared/studio-organization-read'

export type ApprovalReportingContext = {
  organization: StudioOrganizationSnapshot
  requesterId: string
  projectId?: string | null
  participantIds?: readonly string[]
  requesterRoleId?: string
  superiorUsage?: (approverId: string) => number
}
export function heldRoles(context: ApprovalReportingContext): string[] {
  return (
    context.organization.agents
      .find((agent) => agent.agentId === context.requesterId && !agent.disabled)
      ?.assignments.filter(
        (assignment) => assignment.projectId === null || assignment.projectId === context.projectId
      )
      .flatMap((assignment) => assignment.roleIds) ?? []
  )
}

function managerRole(snapshot: StudioOrganizationSnapshot, id: string): string | null {
  const role = snapshot.roles.find((entry) => entry.id === id)
  if (!role) {
    return null
  }
  if (role.managerRoleId) {
    return role.managerRoleId
  }
  const unit = snapshot.organizationUnits.find((entry) => entry.id === role.organizationUnitId)
  return unit?.leadRoleId === id
    ? (snapshot.organizationUnits.find((entry) => entry.id === unit.parentId)?.leadRoleId ?? null)
    : (unit?.leadRoleId ?? null)
}

/** Reporting names do not grant authority: only one active holder in this scope can decide. */
export function resolveApprovalSuperiorPost(
  context: ApprovalReportingContext,
  excluded: readonly string[] = []
): { agentId: string; roleId: string } | null {
  const snapshot = context.organization
  const own = context.requesterRoleId ? [context.requesterRoleId] : heldRoles(context)
  const chief = snapshot.organizationUnits.find(
    (unit) => unit.kind === 'group' && unit.parentId === null
  )?.leadRoleId
  if (chief && own.includes(chief)) {
    return null
  }
  const forbidden = new Set([context.requesterId, ...(context.participantIds ?? []), ...excluded])
  const candidates = new Map<string, string>()
  for (const id of own) {
    const visited = new Set([id])
    let next = managerRole(snapshot, id)
    while (next) {
      if (visited.has(next)) {
        return null
      }
      visited.add(next)
      const holder = resolveStudioOrganizationRole(snapshot, {
        roleId: next,
        projectId: context.projectId ?? null
      })
      if (holder.ok && !forbidden.has(holder.agentId)) {
        candidates.set(holder.agentId, next)
        break
      }
      if (!holder.ok && holder.reason !== 'role_vacant') {
        return null
      }
      next = managerRole(snapshot, next)
    }
    if (!next) {
      return null
    }
  }
  const candidate = [...candidates][0]
  return candidates.size === 1 && candidate ? { agentId: candidate[0], roleId: candidate[1] } : null
}

/** Approval callers need only the current holder; notifications also use the resolved post. */
export function resolveApprovalSuperior(
  context: ApprovalReportingContext,
  excluded: readonly string[] = []
): string | null {
  return resolveApprovalSuperiorPost(context, excluded)?.agentId ?? null
}

/** The 总管 (company root lead) as the decider, unless it is the requester or a participant. */
export function resolveApprovalChief(context: ApprovalReportingContext): string | null {
  const roleId = context.organization.organizationUnits.find(
    (unit) => unit.kind === 'group' && unit.parentId === null
  )?.leadRoleId
  if (!roleId) {
    return null
  }
  const holder = resolveStudioOrganizationRole(context.organization, {
    roleId,
    projectId: context.projectId ?? null
  })
  return holder.ok &&
    holder.agentId !== context.requesterId &&
    !(context.participantIds ?? []).includes(holder.agentId)
    ? holder.agentId
    : null
}

/** Communication limits use existing appointments; these facts grant no action permissions. */
export function communicationWithinReportingScope(
  context: ApprovalReportingContext,
  participants: readonly string[]
): boolean {
  const snapshot = context.organization
  const departments = (id: string) =>
    new Set(
      heldRoles({ ...context, requesterId: id }).flatMap((roleId) => {
        const role = snapshot.roles.find((item) => item.id === roleId)
        return snapshot.organizationUnits.some(
          (unit) => unit.id === role?.organizationUnitId && unit.kind === 'department'
        )
          ? [role!.organizationUnitId!]
          : []
      })
    )
  const reaches = (from: string, to: string) => {
    const seen = new Set<string>()
    let current: string | null = from
    while (current && !seen.has(current)) {
      if (current === to) {
        return true
      }
      seen.add(current)
      current = resolveApprovalSuperior({ ...context, requesterId: current })
    }
    return false
  }
  const own = departments(context.requesterId)
  return (
    participants.length > 0 &&
    participants.every(
      (id) =>
        snapshot.agents.some((agent) => agent.agentId === id && !agent.disabled) &&
        ([...departments(id)].some((unit) => own.has(unit)) ||
          reaches(context.requesterId, id) ||
          reaches(id, context.requesterId))
    )
  )
}
