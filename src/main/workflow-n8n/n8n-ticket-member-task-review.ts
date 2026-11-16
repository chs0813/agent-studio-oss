import { TicketMemberTaskReviewSchema } from '../../shared/studio-ticket-member-task'
import {
  WorkflowReviewDispatchIntentCreateSchema,
  type WorkflowReviewDispatchIntent
} from '../../shared/agent-studio/workflow-review-intent'
import type { N8nReviewTaskDependencies } from './n8n-review-task-service'
import type { TicketTaskHost } from '../workflow/workflow-review-ticket-dispatch'
import { assertTicketTaskLead } from '../studio-tickets/studio-ticket-member-admission'
import { requireN8nReviewTask } from './n8n-review-task-feedback'
import { reconcileTicketMemberResult } from './n8n-ticket-member-task-result'
import { ticketPreliminaryReviewAccepted } from './n8n-ticket-member-followup-output'

export async function reviewTicketMemberTask(
  deps: N8nReviewTaskDependencies,
  input: unknown,
  host: TicketTaskHost
) {
  const request = TicketMemberTaskReviewSchema.parse(input)
  const initial = requireN8nReviewTask(deps.kernel, { contractId: request.contractId })
  if (!initial.ticketTask || !deps.organization) {
    throw new Error('studio_task_not_found')
  }
  const assertCurrent = () => {
    host.assertCurrent()
    assertTicketTaskLead({
      ticket: deps.kernel.tickets.get(initial.ticketTask!.ticketId),
      organization: deps.organization!(),
      callerAgentId: host.authorization.agentId,
      allowClosedTicket: request.verdict === 'cancel'
    })
  }
  assertCurrent()
  reconcileTicketMemberResult(deps, initial)
  const intent = deps.kernel.getWorkflowReviewIntentByContractRound(
    initial.contractId,
    request.round
  )
  if (!intent) {
    throw new Error('studio_task_round_mismatch')
  }
  if (intent.ticketState?.decision) {
    const previous = intent.ticketState.decision
    if (
      previous.verdict !== request.verdict ||
      previous.note !== request.note ||
      previous.agentId !== host.authorization.agentId
    ) {
      throw new Error('studio_task_decision_conflict')
    }
  } else {
    const latest = deps.kernel
      .listWorkflowReviewIntents()
      .filter((entry) => entry.contractId === initial.contractId)
      .every((entry) => entry.round <= request.round)
    if (
      !latest ||
      (request.verdict !== 'cancel' && intent.ticketState?.phase !== 'awaiting_lead')
    ) {
      throw new Error('studio_task_not_awaiting_lead')
    }
    if (request.verdict === 'rework' && request.round >= initial.maxRework) {
      throw new Error('studio_task_rework_limit')
    }
    if (
      request.verdict === 'accept' &&
      initial.ticketTask.mode === 'native_review' &&
      !(await ticketPreliminaryReviewAccepted(deps, intent))
    ) {
      throw new Error('studio_task_independent_review_required')
    }
    assertCurrent()
    deps.kernel.updateTicketMemberTaskState(
      intent.intentId,
      (current) => {
        const state = current.ticketState!
        if (state.decision) {
          if (
            state.decision.verdict !== request.verdict ||
            state.decision.note !== request.note ||
            state.decision.agentId !== host.authorization.agentId
          ) {
            throw new Error('studio_task_decision_conflict')
          }
          return state
        }
        if (request.verdict !== 'cancel' && state.phase !== 'awaiting_lead') {
          throw new Error('studio_task_not_awaiting_lead')
        }
        if (
          request.verdict !== 'cancel' &&
          state.result?.refId !== intent.ticketState?.result?.refId
        ) {
          throw new Error('studio_task_result_changed')
        }
        return {
          ...state,
          phase:
            request.verdict === 'accept'
              ? 'accepted'
              : request.verdict === 'rework'
                ? 'returned'
                : 'cancelled',
          decision: {
            taskId: initial.contractId,
            round: request.round,
            verdict: request.verdict,
            note: request.note,
            agentId: host.authorization.agentId,
            at: (deps.now?.() ?? new Date()).toISOString()
          }
        }
      },
      (deps.now?.() ?? new Date()).toISOString()
    )
  }
  if (request.verdict === 'rework') {
    await dispatchRework(
      deps,
      deps.kernel.getWorkflowReviewIntent(intent.intentId)!,
      host,
      assertCurrent
    )
  }
  return initial
}

async function dispatchRework(
  deps: N8nReviewTaskDependencies,
  previous: WorkflowReviewDispatchIntent,
  host: TicketTaskHost,
  assertCurrent: () => void
) {
  const round = previous.round + 1
  const nextId = `${previous.contractId}:round:${round}`
  let intent = deps.kernel.getWorkflowReviewIntentByContractRound(previous.contractId, round)
  if (!intent) {
    const {
      status: _status,
      workflowRunId: _run,
      claimIdempotencyKey: _claimKey,
      claim: _claim,
      updatedAt: _updated,
      ticketState: _state,
      ...source
    } = previous
    const now = (deps.now?.() ?? new Date()).toISOString()
    const participant = deps
      .room()
      .reviewParticipant(host.authorization.roomId, host.authorization.agentId)
    const next = WorkflowReviewDispatchIntentCreateSchema.parse({
      ...source,
      intentId: nextId,
      round,
      coordinator: participant,
      roomId: host.authorization.roomId,
      ...(previous.ticketTask!.mode === 'lead_review'
        ? { reviewerAgentId: host.authorization.agentId }
        : {}),
      expectedDraftRefId: previous.ticketState!.result!.refId,
      reworkReviewRefId: `${previous.intentId}:lead-decision`,
      idempotencyKey: nextId,
      createdAt: now
    })
    assertCurrent()
    intent = deps.dispatcher.prepare(next).intent
    deps.kernel.updateTicketMemberTaskState(intent.intentId, { phase: 'running' }, now)
  }
  await deps.dispatcher.dispatchTicket({ ...host, intentId: intent.intentId, assertCurrent })
}
