import { createHash } from 'node:crypto'
import type { WorkflowReviewDispatchIntent } from '../../shared/agent-studio/workflow-review-intent'
import type { N8nReviewTaskDependencies } from './n8n-review-task-service'

export function ticketFollowupBinding(
  deps: N8nReviewTaskDependencies,
  intent: WorkflowReviewDispatchIntent,
  kind: 'execute' | 'review'
) {
  const role = kind === 'execute' ? 'executor' : 'reviewer'
  const launch = intent.workflowRunId && deps.kernel.getN8nReviewLaunch(intent.workflowRunId)
  const target = launch && launch.targets.find((entry) => entry.role === role)
  const expected = kind === 'execute' ? intent.executorAgentId : intent.reviewerAgentId
  if (!target || target.binding.managedAgentId !== expected) {
    throw new Error('studio_task_followup_binding_unavailable')
  }
  return target.binding
}

/** Reuse the native queue after the original node seals; it serializes the same task session. */
export function sendTicketFollowup(
  deps: N8nReviewTaskDependencies,
  intent: WorkflowReviewDispatchIntent,
  kind: 'execute' | 'review'
) {
  const queue = deps.memberQueue?.()
  if (!queue) {
    throw new Error('studio_task_queue_unavailable')
  }
  const state = intent.ticketState!
  const notes =
    state.notes?.filter((note) => note.direction === 'executor' && note.status === 'pending') ?? []
  const id = createHash('sha256')
    .update(
      JSON.stringify([intent.intentId, kind, notes.map((note) => note.id), state.result?.refId])
    )
    .digest('hex')
  const original = intent.n8nTask!.definition.nodes.find(
    (node) => node.id === (kind === 'execute' ? 'executor' : 'reviewer')
  )!.task!
  const text =
    kind === 'review'
      ? original.prompt.replace('{{draft}}', JSON.stringify(state.result!.value))
      : `【同一成员任务的追加说明】\n任务：${intent.contractId}；轮次：${intent.round}。沿用当前任务会话，不重新执行已完成的动作。\n首轮/上次结果：${JSON.stringify(state.result!.value)}\n${notes.map((note) => `发送人 ${note.sender.managedAgentId}，时间 ${note.createdAt}：\n${note.text}`).join('\n\n')}\n完成后将本次最终交付写成同样的 JSON（title/body/artifactPath/report/branch/commit/tests）。这会替换待审结果；不要私信另行交付。`
  const item = queue.enqueueManagedRequest({
    hostKey: 'local',
    binding: ticketFollowupBinding(deps, intent, kind),
    text,
    preserveText: true,
    idempotencyKey: `studio-task-followup:${id}`
  })
  const now = (deps.now?.() ?? new Date()).toISOString()
  deps.kernel.updateTicketMemberTaskState(
    intent.intentId,
    (current) => ({
      ...current.ticketState!,
      phase: 'waiting_followup',
      initialResult: current.ticketState!.initialResult ?? current.ticketState!.result,
      notes: current.ticketState!.notes?.map((note) =>
        notes.some((sent) => sent.id === note.id) ? { ...note, deliveryId: item.id } : note
      ),
      followups: [
        ...(current.ticketState!.followups ?? []),
        {
          queueItemId: item.id,
          kind,
          noteIds: notes.map((note) => note.id),
          createdAt: now,
          status: 'queued',
          ...(kind === 'review' ? { draftRefId: state.result!.refId } : {})
        }
      ]
    }),
    now
  )
  return item
}
