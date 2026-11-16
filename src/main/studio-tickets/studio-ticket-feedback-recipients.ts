import type { StudioOrganizationSnapshot } from '../../shared/studio-organization-read'
import { resolveApprovalSuperiorPost } from '../studio-messaging/studio-approval-reporting-line'

type Target = { roleId: string; agentId: string | null; reason?: string; operator?: true }

/** WP16 owns the reporting line; legacy target lists cannot create additional recipients. */
export function resolveStudioTicketFeedbackRecipients(
  snapshot: StudioOrganizationSnapshot | undefined,
  projectId: string | null,
  subjectRoleId: string,
  _rule: { includeSupervisor?: boolean; targets: Target[] }
): Target[] {
  if (!snapshot) {
    return [{ roleId: 'operator', agentId: null, operator: true }]
  }
  const superior = resolveApprovalSuperiorPost({
    organization: snapshot,
    projectId,
    requesterId: '',
    requesterRoleId: subjectRoleId
  })
  return superior ? [superior] : [{ roleId: 'operator', agentId: null, operator: true }]
}
