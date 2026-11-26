import { StudioApprovalPolicyWriteSchema } from '../../../shared/studio-approval-policy'
import type { StudioDirectoryGovernance } from '../../../shared/managed-agent-directory-types'
import { withoutRetiredRoleRules } from './studio-approval-policy-roles'

export function prepareApprovalPolicyWrite(
  value: unknown,
  current: StudioDirectoryGovernance
): StudioDirectoryGovernance {
  const { expectedRevision, policy } = StudioApprovalPolicyWriteSchema.parse(value)
  if (current.revision !== expectedRevision) {
    throw new Error('managed_agent_directory_revision_conflict')
  }
  if (current.revision >= Number.MAX_SAFE_INTEGER) {
    throw new Error('managed_agent_directory_revision_exhausted')
  }
  const roleIds = new Set(current.roles.map((role) => role.id))
  // A rule left over from a removed post may come back with the whole policy: drop it.
  // A rule for a post that never had one is a real mistake and is still refused.
  const retired = new Set(Object.keys(current.approvalPolicy?.byRole ?? {}))
  if (Object.keys(policy.byRole ?? {}).some((id) => !roleIds.has(id) && !retired.has(id))) {
    throw new Error('managed_agent_role_not_found')
  }
  return withoutRetiredRoleRules({
    ...current,
    revision: current.revision + 1,
    approvalPolicy: policy
  })
}
