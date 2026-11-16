import { cancelHeldRoomMessage } from '../room-v2/room-v2-cancel-held-message'
import type { N8nReviewTaskDependencies } from './n8n-review-task-service'
import type { WorkflowReviewDispatchIntent } from '../../shared/agent-studio/workflow-review-intent'
import { notifyCancelledTaskNotes } from './n8n-ticket-member-messages'
import { ticketFollowupBinding } from './n8n-ticket-member-followup-send'

/** Withdraw every still-queued message of this task; never abort an active native turn. */
export async function cancelTicketMemberMessages(
  deps: N8nReviewTaskDependencies,
  task: WorkflowReviewDispatchIntent
) {
  const queue = deps.memberQueue?.()
  const stamp = () => (deps.now?.() ?? new Date()).toISOString()
  for (let round = 0; round <= task.maxRework; round++) {
    const intent = deps.kernel.getWorkflowReviewIntentByContractRound(task.contractId, round)
    if (!intent?.ticketState) {
      continue
    }
    const cancelled = new Set<string>()
    for (const followup of intent.ticketState.followups ?? []) {
      if (followup.status !== 'queued' || !queue) {
        continue
      }
      const scope = {
        hostKey: 'local' as const,
        binding: ticketFollowupBinding(deps, intent, followup.kind)
      }
      const item = queue.list(scope).items.find((entry) => entry.id === followup.queueItemId)
      if (item?.status === 'queued') {
        queue.cancelQueued(scope, item.id, 'workflow')
      }
      if (item?.status === 'queued' || item?.status === 'cancelled') {
        cancelled.add(item.id)
      }
    }
    for (const note of intent.ticketState.notes ?? []) {
      if (note.status !== 'pending' || !note.roomId || !note.deliveryId) {
        continue
      }
      if (
        cancelHeldRoomMessage(
          deps.room().repository,
          note.roomId,
          note.deliveryId,
          'room_task_message_cancelled',
          stamp()
        )
      ) {
        cancelled.add(note.deliveryId)
      }
    }
    const feedback = intent.ticketState.feedbackDelivery
    if (feedback) {
      cancelHeldRoomMessage(
        deps.room().repository,
        feedback.roomId,
        feedback.eventId,
        'room_task_message_cancelled',
        stamp()
      )
    }
    deps.kernel.updateTicketMemberTaskState(
      intent.intentId,
      (current) => ({
        ...current.ticketState!,
        notes: current.ticketState!.notes?.map((note) =>
          note.status === 'pending' && (!note.deliveryId || cancelled.has(note.deliveryId))
            ? { ...note, status: 'cancelled', reason: 'studio_task_closed' }
            : note
        ),
        followups: current.ticketState!.followups?.map((entry) =>
          cancelled.has(entry.queueItemId) ? { ...entry, status: 'superseded' } : entry
        )
      }),
      stamp()
    )
    await notifyCancelledTaskNotes(deps, intent.intentId)
  }
}
