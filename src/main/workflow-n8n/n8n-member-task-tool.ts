import { z } from 'zod'
import { STUDIO_TOOL_NAMES } from '../../shared/studio-role-permissions'
import { N8nReviewTaskIdSchema } from '../../shared/workflow-n8n-review-task'
import { TicketMemberTaskMessageSchema } from '../../shared/studio-ticket-member-task'
import type { N8nReviewTaskService } from './n8n-review-task-service'
import type { TicketMessageCaller } from './n8n-ticket-member-messages'

export const memberTaskConversationTools = [
  {
    name: STUDIO_TOOL_NAMES.getReviewTask,
    description:
      'Read an assigned member task, including the complete result, review state and task messages. Read before acting; the task may have been accepted or cancelled.',
    inputSchema: z.toJSONSchema(N8nReviewTaskIdSchema)
  },
  {
    name: STUDIO_TOOL_NAMES.messageMemberTask,
    description:
      'Write an explanation, correction, question or disagreement on an assigned task. Leads send instructions to the executor; workers ask their lead. Never interrupts the current turn. Undelivered instructions merge; closed tasks cancel them and only notify the sender. Choose a stable idempotencyKey.',
    inputSchema: z.toJSONSchema(TicketMemberTaskMessageSchema)
  }
]
export type MemberTaskConversationOwner = Partial<
  Pick<N8nReviewTaskService, 'getForMember' | 'messageMemberTask'>
>
export async function executeMemberTaskConversationTool(
  owner: MemberTaskConversationOwner,
  tool: string,
  args: unknown,
  caller: TicketMessageCaller
) {
  if (!memberTaskConversationTools.some((entry) => entry.name === tool)) {
    return null
  }
  try {
    if (!caller.isCurrent()) {
      throw new Error('studio_task_caller_denied')
    }
    if (tool === STUDIO_TOOL_NAMES.getReviewTask && owner.getForMember) {
      return { success: true, text: JSON.stringify(owner.getForMember(args, caller)) }
    }
    if (tool === STUDIO_TOOL_NAMES.messageMemberTask && owner.messageMemberTask) {
      return { success: true, text: JSON.stringify(await owner.messageMemberTask(args, caller)) }
    }
    throw new Error('studio_task_owner_unavailable')
  } catch (error) {
    return {
      success: false,
      text:
        error instanceof Error && /^(studio_task_|n8n_review_)[a-z_]+$/.test(error.message)
          ? error.message
          : 'studio_task_invalid_request'
    }
  }
}
