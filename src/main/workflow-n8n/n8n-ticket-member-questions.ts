import { createHash } from 'node:crypto'
import { cancelHeldRoomMessage } from '../room-v2/room-v2-cancel-held-message'
import { ticketMemberTaskClosed } from './n8n-ticket-member-messages'
import { cancelTicketMemberMessages } from './n8n-ticket-member-message-cancel'
import { RoomV2ProductService } from '../room-v2/room-v2-product-service'
import { WakeReceiptSchema } from '../../shared/agent-studio/collaboration-kernel-types'
import type { WorkflowReviewDispatchIntent } from '../../shared/agent-studio/workflow-review-intent'
import type { TicketMemberTaskState } from '../../shared/studio-ticket-member-task'
import type { N8nReviewTaskDependencies } from './n8n-review-task-service'
import { resolveTicketMemberLead } from './n8n-ticket-member-lead'
import { reviewTaskIntents } from './n8n-review-task-feedback'

type Note = NonNullable<TicketMemberTaskState['notes']>[number]
/** Questions stay on the task; one original coordinator wake covers all undelivered questions. */
export async function notifyTicketMemberQuestions(
  deps: N8nReviewTaskDependencies,
  intent: WorkflowReviewDispatchIntent
) {
  if (ticketMemberTaskClosed(deps, intent)) {
    return
  }
  const pending = () =>
    reviewTaskIntents(deps, intent)
      .flatMap((source) => source.ticketState?.notes ?? [])
      .filter((note) => note.direction === 'lead' && note.status === 'pending')
  if (!pending().length) {
    return
  }
  const target = resolveTicketMemberLead(deps, intent)
  const room = deps.room()
  const stamp = () => (deps.now?.() ?? new Date()).toISOString()
  const updateNotes = (change: (note: Note) => Note) => {
    for (const source of reviewTaskIntents(deps, intent)) {
      if (
        !source.ticketState?.notes?.some(
          (note) => note.direction === 'lead' && note.status === 'pending'
        )
      ) {
        continue
      }
      deps.kernel.updateTicketMemberTaskState(
        source.intentId,
        (current) => ({
          ...current.ticketState!,
          notes: current.ticketState!.notes!.map((note) =>
            note.direction === 'lead' && note.status === 'pending' ? change(note) : note
          )
        }),
        stamp()
      )
    }
  }
  const issued = new Map(
    pending()
      .filter((note) => note.deliveryId && note.roomId)
      .map((note) => [note.deliveryId!, note.roomId!])
  )
  for (const [eventId, roomId] of issued) {
    const rows = room.repository.listDeliveries(eventId)
    if (
      rows.some(
        (row) =>
          ['accepted', 'wake_requested', 'working', 'completed'].includes(row.status) ||
          row.nativeTurnId
      )
    ) {
      updateNotes((note) => (note.deliveryId === eventId ? { ...note, status: 'sent' } : note))
      continue
    }
    if (
      !cancelHeldRoomMessage(
        room.repository,
        roomId,
        eventId,
        'room_task_message_rebatched',
        stamp()
      )
    ) {
      return
    }
    updateNotes((note) =>
      note.deliveryId === eventId ? { ...note, deliveryId: undefined, roomId: undefined } : note
    )
  }
  const busy =
    (target.agentId && room.hasActiveDelivery?.(target.roomId, target.agentId)) ||
    deps.kernel.listReconciliationWakes().some((wake) => wake.targetAgentId === target.agentId) ||
    deps
      .memberQueue?.()
      .listActivity?.()
      .some(
        (entry) =>
          entry.agentId === target.agentId &&
          ['working', 'unverifiable', 'attention'].includes(entry.state)
      )
  if (busy) {
    return
  }
  const notes = pending().filter((note) => !note.deliveryId)
  if (!notes.length) {
    return
  }
  const hash = createHash('sha256')
    .update(notes.map((note) => note.id).join(':'))
    .digest('hex')
  const product = new RoomV2ProductService(room.repository, {
    listAgents: () => deps.agents.getManagedAgentInstances()
  })
  const event = product.appendOperatorMessage({
    roomId: target.roomId,
    targetAgentId: target.agentId,
    idempotencyKey: `${intent.intentId}:questions:${hash}`,
    body: `成员任务「${intent.n8nTask!.definition.title}」有 ${notes.length} 条问题/异议。
工单：${intent.ticketTask!.ticketId}
任务：${intent.contractId}；轮次：${intent.round}
请调用 studio_get_review_task 读取 ticketHistory 中 notes 的完整正文并在任务上答复，不要私信派工。
首条：${notes[0]!.id}；末条：${notes.at(-1)!.id}
${notes[0]!.text.slice(0, 1000)}`
  })
  updateNotes((note) =>
    notes.some((entry) => entry.id === note.id)
      ? { ...note, deliveryId: event.id, roomId: target.roomId }
      : note
  )
  if (!target.agentId) {
    updateNotes((note) =>
      note.deliveryId === event.id ? { ...note, status: 'sent', reason: undefined } : note
    )
    return
  }
  const receipt = WakeReceiptSchema.safeParse(await room.deliver(event, target.agentId))
  if (ticketMemberTaskClosed(deps, intent)) {
    await cancelTicketMemberMessages(deps, intent)
    return
  }
  const held = room.repository
    .listDeliveries(event.id)
    .some((row) => row.agentId === target.agentId && row.status === 'held')
  if (
    !receipt.success ||
    (!held &&
      ['failed', 'rejected', 'expired', 'cancelled', 'unknown'].includes(receipt.data.state))
  ) {
    throw new Error('n8n_review_notification_unverifiable')
  }
  if (!held) {
    updateNotes((note) => (note.deliveryId === event.id ? { ...note, status: 'sent' } : note))
  }
}
