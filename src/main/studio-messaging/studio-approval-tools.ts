import { STUDIO_TOOL_NAMES } from '../../shared/studio-role-permissions'
import { z } from 'zod'
import {
  StudioApprovalDecisionSchema,
  StudioApprovalRequestSchema,
  StudioApprovalListSchema
} from '../../shared/studio-approval'
import { discussionReportTools } from './studio-discussion-reports'

export const studioApprovalTools = [
  ...discussionReportTools,
  {
    name: STUDIO_TOOL_NAMES.decideApproval,
    description:
      'Approve, decline or escalate an original approval assigned to you as the configured superior. A post or tool permission alone never grants approval authority; user-only requests remain user-only. Revoking remaining plan approval is operator-only through its Room card; Agents cannot revoke user plans.',
    inputSchema: z.toJSONSchema(StudioApprovalDecisionSchema)
  },
  {
    name: STUDIO_TOOL_NAMES.requestApproval,
    description:
      'Ask the operator to approve something before you do it: spending money (spend), publishing anything outside (publish), or an action that cannot be undone (irreversible). The request waits for the configured approver. An organization plan lists a document or open ticket, projectId and exact tool arguments: one operator approval permits each listed organization call once; ordinary tool calls match automatically. The user can revoke remaining entries in its Room card. Spend, publish, privacy and irreversible calls cannot use a plan. For temporary claude.ai connectors use category=claude_ai_connectors, claudeAiConnectors={action:"request",ticketId?:string}, title and detail as reason. Your organizational superior decides; do not self-approve. Use action:"release" with the same category to close your own authorization immediately. User preference settings are user-only. Do not go ahead until the answer arrives as a message to you.',
    inputSchema: z.toJSONSchema(StudioApprovalRequestSchema)
  },
  {
    name: STUDIO_TOOL_NAMES.listApprovals,
    description:
      'List pending approval requests. Pass roomId and attentionId to read one authorized original request and its strict source parameters before deciding; a summary alone is not execution authorization.',
    inputSchema: z.toJSONSchema(StudioApprovalListSchema)
  }
]
