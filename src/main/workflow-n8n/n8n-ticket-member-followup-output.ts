import { createHash } from 'node:crypto'
import type { NativeChatQueueItem } from '../../shared/native-chat-message-queue'
import { ResultRefSchema } from '../../shared/agent-studio/collaboration-kernel-types'
import { TicketMemberTaskResultSchema } from '../../shared/studio-ticket-member-task'
import { WorkflowReviewVerdictSchema } from '../../shared/agent-studio/workflow-review-verdict'
import type { WorkflowReviewDispatchIntent } from '../../shared/agent-studio/workflow-review-intent'
import type { N8nReviewTaskDependencies } from './n8n-review-task-service'
import { unwrapNativeWorkflowJsonReply } from '../workflow/native-workflow-json-reply'
import { workflowReviewDraftAcknowledged } from '../workflow/workflow-review-draft-acknowledgement'
import { ticketFollowupBinding } from './n8n-ticket-member-followup-send'

export async function ticketPreliminaryReviewAccepted(
  deps: N8nReviewTaskDependencies,
  intent: WorkflowReviewDispatchIntent
) {
  const state = intent.ticketState!
  if (!state.initialResult || state.result?.refId === state.initialResult.refId) {
    return deps.dispatcher.readVerdictEvidence(intent.intentId).accepted
  }
  const review = state.review
  if (
    review?.draftRefId !== state.result?.refId ||
    !review?.queueItemId ||
    review.verdict !== 'accept'
  ) {
    return false
  }
  const completed = state.followups?.find(
    (entry) =>
      entry.queueItemId === review.queueItemId &&
      entry.kind === 'review' &&
      entry.status === 'completed' &&
      entry.draftRefId === state.result?.refId
  )
  const queue = deps.memberQueue?.()
  const item = queue
    ?.list({ hostKey: 'local', binding: ticketFollowupBinding(deps, intent, 'review') })
    .items.find((entry) => entry.id === completed?.queueItemId)
  if (!item || item.status !== 'completed') {
    return false
  }
  const output = await readTicketFollowupOutput(deps, intent, item, 'review')
  return output.refId === review.refId && output.review?.decision === 'accept'
}

/** Queue.readFinal certifies the exact native turn; preserve its reference and original text. */
export async function readTicketFollowupOutput(
  deps: N8nReviewTaskDependencies,
  intent: WorkflowReviewDispatchIntent,
  item: NativeChatQueueItem,
  kind: 'execute' | 'review'
) {
  const queue = deps.memberQueue!()
  const final = await queue.readFinal(item)
  const text = final.reply
  const current = queue.list(item).items.find((entry) => entry.id === item.id)
  const expected = kind === 'execute' ? intent.executorAgentId : intent.reviewerAgentId
  if (
    !current?.finalMessageId ||
    current.finalMessageId !== final.messageId ||
    current.status !== 'completed' ||
    current.turnId !== item.turnId ||
    current.binding.managedAgentId !== expected
  ) {
    throw new Error('studio_task_followup_result_unverifiable')
  }
  const ref = ResultRefSchema.parse({
    schemaVersion: 1,
    kind: 'provider_message',
    refId: `task-followup-result:${createHash('sha256').update(item.id).digest('hex')}`,
    scope: { kind: 'task', id: intent.contractId },
    provider: current.binding.agent,
    sessionId: current.binding.sessionId,
    messageId: current.finalMessageId,
    ownerAgentId: expected
  })
  const value: unknown = JSON.parse(unwrapNativeWorkflowJsonReply(text))
  if (kind === 'review') {
    const review = WorkflowReviewVerdictSchema.parse(value)
    if (!workflowReviewDraftAcknowledged(review.receivedDraft, intent.ticketState?.result?.value)) {
      throw new Error('studio_task_followup_review_mismatch')
    }
    deps.kernel.putReference(ref)
    deps.kernel.putWorkflowResultMaterialization({
      resultRef: ref,
      value: text,
      updatedAt: current.updatedAt
    })
    return { refId: ref.refId, review }
  }
  const result = TicketMemberTaskResultSchema.parse(value)
  deps.kernel.putReference(ref)
  deps.kernel.putWorkflowResultMaterialization({
    resultRef: ref,
    value: text,
    updatedAt: current.updatedAt
  })
  return { refId: ref.refId, result }
}
