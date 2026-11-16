import type {
  ManagedAgentDirectorySnapshot,
  ManagedAgentStructureWrite
} from './managed-agent-directory-types'

/** Seats in a post, counting org-wide assignments only (a project assignment is not a seat). */
export function departmentPostSeats(
  snapshot: ManagedAgentDirectorySnapshot,
  postId: string
): number {
  return snapshot.profiles.filter((profile) =>
    profile.assignments.some(
      (assignment) => assignment.projectId === null && assignment.roleIds.includes(postId)
    )
  ).length
}

/**
 * Where an Agent put into a department sits, with no reporting line to choose: the lead post while
 * it is empty, otherwise a new post under the lead, as an approved hire gets. The reporting chain
 * then follows from the structure itself — staff report to their department's lead, and a
 * department's lead to its parent department's lead.
 */
export function planDepartmentSeat(
  snapshot: ManagedAgentDirectorySnapshot,
  unitId: string,
  args: { key: string; postName: string }
): { postId: string; lead: boolean; structure: ManagedAgentStructureWrite | null } {
  const units = snapshot.organizationUnits ?? []
  const unit = units.find((entry) => entry.id === unitId && entry.kind !== 'group')
  if (!unit) {
    throw new Error('studio_department_not_found')
  }
  const leadPost = snapshot.roles.find((role) => role.id === unit.leadRoleId)
  if (leadPost && departmentPostSeats(snapshot, leadPost.id) === 0) {
    return { postId: leadPost.id, lead: true, structure: null }
  }
  if (!leadPost) {
    // A unit drawn by hand has no posts yet; its first Agent opens the lead post.
    const postId = `${unit.id}-lead-${args.key}`
    return {
      postId,
      lead: true,
      structure: {
        expectedRevision: snapshot.revision,
        organizationUnits: units.map((entry) =>
          entry.id === unit.id ? { ...entry, leadRoleId: postId } : entry
        ),
        roles: [
          ...snapshot.roles,
          { id: postId, name: '负责人', responsibilities: '', organizationUnitId: unit.id }
        ],
        structurePositions: snapshot.structurePositions ?? [],
        appointments: []
      }
    }
  }
  const postId = `${unit.id}-member-${args.key}`
  return {
    postId,
    lead: false,
    structure: {
      expectedRevision: snapshot.revision,
      organizationUnits: units,
      roles: [
        ...snapshot.roles,
        {
          id: postId,
          name: args.postName.trim().slice(0, 80) || '成员',
          responsibilities: '',
          organizationUnitId: unit.id,
          managerRoleId: leadPost.id
        }
      ],
      structurePositions: snapshot.structurePositions ?? [],
      appointments: []
    }
  }
}
