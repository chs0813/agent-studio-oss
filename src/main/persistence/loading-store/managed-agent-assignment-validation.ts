import type {
  ManagedAgentAssignment,
  StudioDirectoryGovernance
} from '../../../shared/managed-agent-directory-types'

/** An Agent belongs to each project at most once, and only to projects and posts that exist. */
export function validateAssignments(
  projects: readonly { id: string }[],
  assignments: ManagedAgentAssignment[],
  current: StudioDirectoryGovernance
) {
  if (new Set(assignments.map((entry) => entry.projectId)).size !== assignments.length) {
    throw new Error('managed_agent_duplicate_project_membership')
  }
  const projectIds = new Set(projects.map((project) => project.id))
  const roles = new Set(current.roles.map((role) => role.id))
  for (const assignment of assignments) {
    if (assignment.projectId !== null && !projectIds.has(assignment.projectId)) {
      throw new Error('managed_agent_project_not_found')
    }
    if (
      new Set(assignment.roleIds).size !== assignment.roleIds.length ||
      assignment.roleIds.some((id) => !roles.has(id))
    ) {
      throw new Error('managed_agent_role_not_found')
    }
  }
}
