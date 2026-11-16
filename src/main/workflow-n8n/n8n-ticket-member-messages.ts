import { mergeTicketTaskInstruction } from './n8n-ticket-member-message-merge'
import { createHash } from 'node:crypto'
import { FrozenNativeSessionBindingSchema } from '../../shared/native-session-preparation-schema'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import { TicketMemberTaskMessageSchema } from '../../shared/studio-ticket-member-task'
import type { WorkflowReviewDispatchIntent } from '../../shared/agent-studio/workflow-review-intent'
import { resolveStudioOrganizationRole } from '../../shared/studio-organization-read'
import type { N8nReviewTaskDependencies } from './n8n-review-task-service'
import { requireN8nReviewTask, latestReviewTaskIntent } from './n8n-review-task-feedback'

export type TicketMessageCaller = { binding: NativeSessionBinding; isCurrent(): boolean }
export function authorizeTicketMember(
  deps: N8nReviewTaskDependencies,
  initial: WorkflowReviewDispatchIntent,
  caller: TicketMessageCaller
) {
  if (!caller.isCurrent() || !initial.ticketTask || !deps.organization) {
    throw new Error('studio_task_caller_denied')
  }
  const snapshot = deps.organization()
  const agent = snapshot.agents.find(
    (entry) =>
      entry.agentId === caller.binding.managedAgentId &&
      entry.system === caller.binding.agent &&
      !entry.disabled
  )
  if (!agent) {
    throw new Error('studio_task_caller_denied')
  }
  const unit = snapshot.organizationUnits.find((entry) => entry.id === initial.ticketTask!.unitId)
  const lead =
    unit?.leadRoleId &&
    resolveStudioOrganizationRole(snapshot, {
      roleId: unit.leadRoleId,
      projectId: initial.n8nTask!.projectId
    })
  const isLead =
    agent.agentId === deps.kernel.tickets.get(initial.ticketTask.ticketId)?.dispatch?.leadAgentId ||
    !!(lead && lead.ok && lead.agentId === agent.agentId)
  if (
    !isLead &&
    ![
      initial.executorAgentId,
      initial.reviewerAgentId,
      initial.coordinator.roomBinding.agentId
    ].includes(agent.agentId)
  ) {
    throw new Error('studio_task_caller_denied')
  }
  return { agent, isLead }
}
export function ticketMemberTaskClosed(
  deps: N8nReviewTaskDependencies,
  intent: WorkflowReviewDispatchIntent
) {
  for (let round = 0; round <= intent.maxRework; round++) {
    const state = deps.kernel.getWorkflowReviewIntentByContractRound(
      intent.contractId,
      round
    )?.ticketState
    if (state && ['accepted', 'cancelled'].includes(state.phase)) {
      return true
    }
  }
  return deps.kernel.tickets.get(intent.ticketTask!.ticketId)?.status === 'accepted'
}
export async function messageTicketMemberTask(
  deps: N8nReviewTaskDependencies,
  input: unknown,
  caller: TicketMessageCaller
) {
  const request = TicketMemberTaskMessageSchema.parse(input)
  const initial = requireN8nReviewTask(deps.kernel, { contractId: request.contractId })
  const { isLead } = authorizeTicketMember(deps, initial, caller)
  const sender = FrozenNativeSessionBindingSchema.parse(caller.binding)
  const intent = latestReviewTaskIntent(deps, initial)
  const id = `task-note:${createHash('sha256').update(`${initial.contractId}:${sender.managedAgentId}:${request.idempotencyKey}`).digest('hex')}`
  const existing = deps.kernel
    .listWorkflowReviewIntents()
    .filter((entry) => entry.contractId === initial.contractId)
    .flatMap((entry) => entry.ticketState?.notes ?? [])
    .find((note) => note.id === id)
  if (existing) {
    if (existing.text !== request.text) {
      throw new Error('studio_task_message_conflict')
    }
    return initial
  }
  const now = (deps.now?.() ?? new Date()).toISOString()
  deps.kernel.updateTicketMemberTaskState(
    intent.intentId,
    (current) => {
      const state = current.ticketState!
      const closed = ticketMemberTaskClosed(deps, current)
      return {
        ...state,
        phase: !closed && isLead && state.result ? 'waiting_followup' : state.phase,
        notes: [
          ...(state.notes ?? []),
          {
            id,
            text: request.text,
            sender,
            direction: isLead ? 'executor' : 'lead',
            createdAt: now,
            status: closed ? 'cancelled' : 'pending',
            ...(closed ? { reason: 'studio_task_closed' } : {})
          }
        ]
      }
    },
    now
  )
  await mergeTicketTaskInstruction(deps, deps.kernel.getWorkflowReviewIntent(intent.intentId)!, id)
  await notifyCancelledTaskNotes(deps, intent.intentId)
  deps.onFeedbackPending?.()
  return initial
}

/** Only passive notices reach the sender; never dispatch cancelled instructions to the worker. */
export async function notifyCancelledTaskNotes(deps: N8nReviewTaskDependencies, intentId: string) {
  const intent = deps.kernel.getWorkflowReviewIntent(intentId)!
  for (const note of intent.ticketState?.notes ?? []) {
    if (note.status !== 'cancelled' || note.notificationId) {
      continue
    }
    const queue = deps.memberQueue?.()
    if (!queue) {
      throw new Error('studio_task_queue_unavailable')
    }
    const item = queue.enqueueManagedRequest({
      hostKey: 'local',
      binding: note.sender,
      text: `【任务说明已撤销】${intent.contractId}\n${note.reason ?? 'studio_task_closed'}\n${note.text}`,
      idempotencyKey: `${note.id}:cancel-notice`,
      preserveText: true,
      notificationOnly: true
    })
    deps.kernel.updateTicketMemberTaskState(
      intentId,
      (current) => ({
        ...current.ticketState!,
        notes: current.ticketState!.notes!.map((entry) =>
          entry.id === note.id ? { ...entry, notificationId: item.id } : entry
        )
      }),
      (deps.now?.() ?? new Date()).toISOString()
    )
  }
}
