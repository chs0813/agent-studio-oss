import { StudioApprovalPolicyWriteSchema } from '../../../shared/studio-approval-policy'
import type { StudioDirectoryGovernance } from '../../../shared/managed-agent-directory-types'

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
  if (Object.keys(policy.byRole ?? {}).some((id) => !roleIds.has(id))) {
    throw new Error('managed_agent_role_not_found')
  }
  return { ...current, revision: current.revision + 1, approvalPolicy: policy }
}
