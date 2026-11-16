import type { N8nReviewTaskDependencies } from './n8n-review-task-service'
import type { WorkflowReviewDispatchIntent } from '../../shared/agent-studio/workflow-review-intent'
import { ticketFollowupBinding } from './n8n-ticket-member-followup-send'

/** Persist submission before RPC so a lost acknowledgment cannot replay an instruction. */
export async function mergeTicketTaskInstruction(
  deps: N8nReviewTaskDependencies,
  intent: WorkflowReviewDispatchIntent,
  noteId: string
) {
  const queue = deps.memberQueue?.()
  const note = intent.ticketState?.notes?.find((entry) => entry.id === noteId)
  if (!queue?.appendToActiveTurn || note?.direction !== 'executor' || note.status !== 'pending') {
    return
  }
  const scope = {
    hostKey: 'local' as const,
    binding: ticketFollowupBinding(deps, intent, 'execute')
  }
  const active = queue
    .list(scope)
    .items.find((item) => ['submitted', 'working'].includes(item.status) && item.turnId)
  if (!active) {
    return
  }
  const stamp = () => (deps.now?.() ?? new Date()).toISOString()
  deps.kernel.updateTicketMemberTaskState(
    intent.intentId,
    (current) => ({
      ...current.ticketState!,
      notes: current.ticketState!.notes!.map((entry) =>
        entry.id === noteId ? { ...entry, status: 'submitting', deliveryId: active.id } : entry
      )
    }),
    stamp()
  )
  let accepted = false
  let uncertain = false
  try {
    accepted = await queue.appendToActiveTurn(
      scope,
      active.id,
      `【同一任务的补充说明】\n任务：${intent.contractId}\n发送人：${note.sender.managedAgentId}\n${note.text}`,
      note.id
    )
  } catch {
    uncertain = true
  }
  deps.kernel.updateTicketMemberTaskState(
    intent.intentId,
    (current) => ({
      ...current.ticketState!,
      notes: current.ticketState!.notes!.map((entry) =>
        entry.id === noteId && entry.status !== 'cancelled'
          ? {
              ...entry,
              status: accepted ? 'sent' : uncertain ? 'unknown' : 'pending',
              deliveryId: accepted || uncertain ? active.id : undefined,
              ...(uncertain ? { reason: 'studio_task_note_merge_unverifiable' } : {})
            }
          : entry
      ),
      followups: current.ticketState!.followups?.map((followup) =>
        accepted && followup.queueItemId === active.id
          ? { ...followup, noteIds: [...new Set([...followup.noteIds, noteId])] }
          : followup
      )
    }),
    stamp()
  )
}

export function recoverTicketMessageMerges(deps: N8nReviewTaskDependencies) {
  for (const intent of deps.kernel.listWorkflowReviewIntents()) {
    if (
      !intent.ticketTask ||
      !intent.ticketState?.notes?.some((note) => note.status === 'submitting')
    ) {
      continue
    }
    deps.kernel.updateTicketMemberTaskState(
      intent.intentId,
      (current) => ({
        ...current.ticketState!,
        notes: current.ticketState!.notes!.map((note) =>
          note.status === 'submitting'
            ? { ...note, status: 'unknown', reason: 'studio_task_note_merge_unverifiable' }
            : note
        )
      }),
      (deps.now?.() ?? new Date()).toISOString()
    )
  }
}
