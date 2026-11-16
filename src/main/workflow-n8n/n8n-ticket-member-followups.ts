import { cancelTicketMemberMessages } from './n8n-ticket-member-message-cancel'
import { workflowReviewVerdictReasons } from '../../shared/agent-studio/workflow-review-verdict'
import type { N8nReviewTaskDependencies } from './n8n-review-task-service'
import type { WorkflowReviewDispatchIntent } from '../../shared/agent-studio/workflow-review-intent'
import { reconcileTicketMemberResult } from './n8n-ticket-member-task-result'
import { ticketMemberTaskClosed } from './n8n-ticket-member-messages'
import { sendTicketFollowup, ticketFollowupBinding } from './n8n-ticket-member-followup-send'
import { readTicketFollowupOutput } from './n8n-ticket-member-followup-output'

export async function reconcileTicketMemberFollowups(
  deps: N8nReviewTaskDependencies,
  initial: WorkflowReviewDispatchIntent
) {
  let intent = reconcileTicketMemberResult(deps, initial)
  const queue = deps.memberQueue?.()
  const stamp = () => (deps.now?.() ?? new Date()).toISOString()
  const read = () => deps.kernel.getWorkflowReviewIntent(intent.intentId)!
  if (ticketMemberTaskClosed(deps, intent)) {
    await cancelTicketMemberMessages(deps, intent)
    return read()
  }
  if (!intent.ticketState?.result || !queue) {
    return intent
  }
  const active = intent.ticketState.followups?.findLast((entry) => entry.status === 'queued')
  if (active) {
    const scope = {
      hostKey: 'local' as const,
      binding: ticketFollowupBinding(deps, intent, active.kind)
    }
    const item = queue.list(scope).items.find((entry) => entry.id === active.queueItemId)
    const pending =
      intent.ticketState.notes?.filter(
        (note) => note.direction === 'executor' && note.status === 'pending' && !note.deliveryId
      ) ?? []
    if (item?.status === 'queued' && active.kind === 'execute' && pending.length) {
      queue.cancelQueued(scope, item.id, 'workflow')
      deps.kernel.updateTicketMemberTaskState(
        intent.intentId,
        (current) => ({
          ...current.ticketState!,
          followups: current.ticketState!.followups!.map((entry) =>
            entry.queueItemId === item.id ? { ...entry, status: 'superseded' } : entry
          ),
          notes: current.ticketState!.notes?.map((note) =>
            note.deliveryId === item.id ? { ...note, deliveryId: undefined } : note
          )
        }),
        stamp()
      )
      intent = read()
    } else {
      let errorCode = item?.errorCode
      if (!item || ['failed', 'unknown', 'interrupted', 'cancelled'].includes(item.status)) {
        errorCode ??= 'studio_task_followup_unverifiable'
      } else if (item.status === 'completed') {
        try {
          const output = await readTicketFollowupOutput(deps, intent, item, active.kind)
          deps.kernel.updateTicketMemberTaskState(
            intent.intentId,
            (current) => ({
              ...current.ticketState!,
              phase: 'awaiting_lead',
              ...(output.result ? { result: { refId: output.refId, value: output.result } } : {}),
              ...(output.review
                ? {
                    review: {
                      refId: output.refId,
                      verdict: output.review.decision,
                      ...(output.review.decision === 'rework'
                        ? { reasons: workflowReviewVerdictReasons(output.review) ?? undefined }
                        : {}),
                      queueItemId: item.id,
                      draftRefId: active.draftRefId
                    }
                  }
                : {}),
              notes: current.ticketState!.notes?.map((note) =>
                active.noteIds.includes(note.id) ? { ...note, status: 'sent' } : note
              ),
              followups: current.ticketState!.followups!.map((entry) =>
                entry.queueItemId === item.id
                  ? { ...entry, status: 'completed', resultRefId: output.refId }
                  : entry
              )
            }),
            stamp()
          )
        } catch (error) {
          errorCode =
            error instanceof Error && /^studio_task_[a-z_]+$/.test(error.message)
              ? error.message
              : 'studio_task_followup_result_unverifiable'
        }
      } else {
        return intent
      }
      if (errorCode) {
        deps.kernel.updateTicketMemberTaskState(
          intent.intentId,
          (current) => ({
            ...current.ticketState!,
            phase: 'awaiting_lead',
            notes: current.ticketState!.notes?.map((note) =>
              active.noteIds.includes(note.id) ? { ...note, status: 'sent' } : note
            ),
            followups: current.ticketState!.followups!.map((entry) =>
              entry.queueItemId === active.queueItemId
                ? { ...entry, status: 'failed', errorCode }
                : entry
            )
          }),
          stamp()
        )
      }
      intent = read()
    }
  }
  if (
    intent.ticketState?.notes?.some(
      (note) => note.direction === 'executor' && note.status === 'submitting'
    )
  ) {
    return intent
  }
  if (
    !intent.ticketState?.followups?.some((entry) => entry.status === 'queued') &&
    intent.ticketState?.phase === 'waiting_followup' &&
    !intent.ticketState.notes?.some(
      (note) => note.direction === 'executor' && note.status === 'pending'
    )
  ) {
    deps.kernel.updateTicketMemberTaskState(
      intent.intentId,
      (current) => ({ ...current.ticketState!, phase: 'awaiting_lead' }),
      stamp()
    )
    intent = read()
  }
  if (
    intent.ticketState?.notes?.some(
      (note) => note.direction === 'executor' && note.status === 'pending' && !note.deliveryId
    )
  ) {
    sendTicketFollowup(deps, intent, 'execute')
  } else if (
    intent.ticketTask?.mode === 'native_review' &&
    intent.ticketState?.result &&
    intent.ticketState.initialResult &&
    intent.ticketState.result.refId !== intent.ticketState.initialResult.refId &&
    !intent.ticketState.followups?.some(
      (entry) => entry.kind === 'review' && entry.draftRefId === intent.ticketState!.result!.refId
    )
  ) {
    sendTicketFollowup(deps, intent, 'review')
  }
  return read()
}
