import { resolveTicketMemberLead } from './n8n-ticket-member-lead'
import { notifyTicketMemberQuestions } from './n8n-ticket-member-questions'
import { reconcileTicketMemberFollowups } from './n8n-ticket-member-followups'
import { createHash } from 'node:crypto'
import type { N8nReviewTaskDependencies } from './n8n-review-task-service'
import type { WorkflowReviewDispatchIntent } from '../../shared/agent-studio/workflow-review-intent'
import { RoomV2ProductService } from '../room-v2/room-v2-product-service'
import { WakeReceiptSchema } from '../../shared/agent-studio/collaboration-kernel-types'
import { ticketMemberFailureText } from './n8n-ticket-member-failure-text'
import { remindTicketMemberStall } from './n8n-ticket-member-stall'

/** Uses the original coordinator feedback channel, targeting the department's current lead. */
export async function notifyTicketMemberTask(
  deps: N8nReviewTaskDependencies,
  initial: WorkflowReviewDispatchIntent
) {
  let intent = await reconcileTicketMemberFollowups(deps, initial)
  await notifyTicketMemberQuestions(deps, intent)
  intent = deps.kernel.getWorkflowReviewIntent(intent.intentId)!
  const state = intent.ticketState
  if (state?.phase === 'running') {
    await remindTicketMemberStall(deps, intent)
    return
  }
  if (!state || !['awaiting_lead', 'failed'].includes(state.phase)) {
    return
  }
  const target = resolveTicketMemberLead(deps, intent)
  const room = deps.room()
  if (target.agentId && room.hasActiveDelivery?.(target.roomId, target.agentId)) {
    return
  }
  const product = new RoomV2ProductService(room.repository, {
    listAgents: () => deps.agents.getManagedAgentInstances()
  })
  const event = product.appendOperatorMessage({
    roomId: target.roomId,
    targetAgentId: target.agentId,
    idempotencyKey: `${intent.intentId}:lead:${createHash('sha256')
      .update(
        JSON.stringify([state.phase, state.result?.refId, state.followups?.at(-1), target.agentId])
      )
      .digest('hex')}`,
    body: `成员任务：${intent.n8nTask!.definition.title}\n工单：${intent.ticketTask!.ticketId}\n任务：${intent.contractId}；轮次：${intent.round}；状态：${state.phase}\n${state.result ? `完成：${state.result.value.report.summary}\n验证：${state.result.value.report.verification}\n未决项：${state.result.value.report.openIssues.length}；提交：${state.result.value.commit.slice(0, 240)}` : ticketMemberFailureText(state.failureReason)}\n${
      state.followups
        ?.filter((entry) => entry.errorCode)
        .slice(-5)
        .map((entry) => `追加回合 ${entry.queueItemId}：${entry.errorCode}`)
        .join('\n') ?? ''
    }\n${
      state.notes
        ?.filter((note) => note.status === 'unknown')
        .slice(-5)
        .map((note) => `说明 ${note.id}：${note.reason}`)
        .join('\n') ?? ''
    }\n${state.initialResult && state.followups?.some((entry) => entry.errorCode) ? `首轮结果：${state.initialResult.refId}；${state.initialResult.value.report.summary}\n` : ''}${state.review ? `跨系统初审：${state.review.verdict}；${state.review.reasons?.slice(0, 1500) ?? ''}\n` : ''}请用 studio_get_review_task 读取完整结果和说明，再用 studio_review_member_task 验收或退回（contractId、round、verdict、note）。不要私信派工。`
  })
  deps.kernel.updateTicketMemberTaskState(
    intent.intentId,
    (current) => ({
      ...current.ticketState!,
      feedbackDelivery: { roomId: target.roomId, eventId: event.id }
    }),
    (deps.now?.() ?? new Date()).toISOString()
  )
  if (!target.agentId) {
    return
  }
  const receipt = WakeReceiptSchema.safeParse(await room.deliver(event, target.agentId))
  if (
    !receipt.success ||
    ['failed', 'rejected', 'expired', 'cancelled', 'unknown'].includes(receipt.data.state)
  ) {
    throw new Error('n8n_review_notification_unverifiable')
  }
}
