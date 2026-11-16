import { FLOATING_TERMINAL_WORKTREE_ID } from '../../shared/constants'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import type { ManagedAgentProjectMembershipStatus } from '../../shared/managed-agent-access-types'
import { parseWorkspaceKey } from '../../shared/workspace-scope'
import {
  managedAgentWorkspaceProject,
  type ManagedAgentWorkspaceProjectSource
} from './managed-agent-workspace-project'

/** Membership is necessary for project task dispatch, not a business grant or native sandbox. */
export function managedAgentProjectMembership(
  agent: ManagedAgentInstance,
  source?: ManagedAgentWorkspaceProjectSource
): ManagedAgentProjectMembershipStatus {
  if (
    agent.workspaceId === FLOATING_TERMINAL_WORKTREE_ID ||
    parseWorkspaceKey(agent.workspaceId)?.type === 'folder'
  ) {
    return 'not-project-scoped'
  }
  const project = managedAgentWorkspaceProject(agent.workspaceId, source)
  if (!project || !source?.getManagedAgentDirectory) {
    return 'unconfirmed'
  }
  const profile = source
    .getManagedAgentDirectory()
    .profiles.find((entry) => entry.agentId === agent.id)
  return profile?.assignments.some((assignment) => assignment.projectId === project.id)
    ? 'member'
    : 'not-member'
}

export function taskBusProjectMembershipFailure(
  status: ManagedAgentProjectMembershipStatus | undefined
): string | null {
  return status === 'not-member'
    ? 'target_agent_project_membership_required'
    : status === 'unconfirmed'
      ? 'target_agent_project_unconfirmed'
      : null
}
