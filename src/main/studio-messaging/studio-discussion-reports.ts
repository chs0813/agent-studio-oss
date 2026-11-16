import { readDecisionMemo } from '../room-v2/room-v2-decision-memo'
import { decideDecisionMemo } from '../room-v2/room-v2-memo-approval'
import { watchDecisionMemos } from '../room-v2/room-v2-memo-autoapproval'
import type { StudioApprovalQueue } from './studio-approval-queue'
import { studioApprovalAttentionId } from './studio-approval-requests'
import { STUDIO_TOOL_NAMES } from '../../shared/studio-role-permissions'
import { z } from 'zod'
import { discussionReviewer } from '../../shared/studio-discussion-reviewer'
import type { StudioOrganizationReader } from '../../shared/studio-organization-read'
import type { RoomV2Repository } from '../room-v2/room-v2-repository'
import type { StudioTicketService } from '../studio-tickets/studio-ticket-service'

const targetSchema = z
  .object({ roomId: z.string().min(1).max(200), eventId: z.string().min(1).max(200) })
  .strict()
export const discussionReportTools = [
  STUDIO_TOOL_NAMES.readDiscussionReport,
  STUDIO_TOOL_NAMES.approveDiscussionReport
].map((name) => ({
  name,
  description:
    name === 'studio_read_discussion_report'
      ? 'Read a discussion report assigned to you by the organization reporting relationship, including dissent.'
      : 'Explicitly approve an assigned discussion report and dispatch its work items. User-only decisions cannot be approved by an Agent.',
  inputSchema: z.toJSONSchema(targetSchema)
}))

/** Report reading keeps its resource guard; approval delegates to WP16 and the original memo owner. */
export function composeDiscussionReports(deps: {
  repository: RoomV2Repository
  organization: StudioOrganizationReader
  tickets: Pick<StudioTicketService, 'openFromMemo'>
  approvals: StudioApprovalQueue
}) {
  const close = watchDecisionMemos(deps.repository, () => deps.tickets, deps.approvals)
  return {
    close,
    execute(tool: string, args: unknown, agentId: string) {
      if (!discussionReportTools.some((entry) => entry.name === tool)) {
        return null
      }
      const target = targetSchema.parse(args)
      const { reply, request, memo } = readDecisionMemo(deps.repository, target)
      const key = `decision-memo:${reply.id}`
      const legacyReviewer =
        request.discussionDecision?.reviewerAgentId === agentId &&
        discussionReviewer(deps.organization(), reply.actor.id) === agentId
      if (
        !legacyReviewer &&
        !deps.approvals.canDecide(target.roomId, studioApprovalAttentionId(key), agentId)
      ) {
        throw new Error('studio_discussion_reviewer_denied')
      }
      if (tool === 'studio_read_discussion_report') {
        return { success: true as const, text: JSON.stringify({ body: reply.body, memo }) }
      }
      if (memo.approval.needsOperator) {
        throw new Error('room_decision_memo_needs_operator')
      }
      decideDecisionMemo(deps.repository, deps.approvals, target, agentId)
      return { success: true as const, text: '报告已明确批准，工作项已交原工单入口。' }
    }
  }
}
