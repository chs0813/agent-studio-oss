import {
  N8nReviewTaskIdSchema,
  type N8nReviewTaskView
} from '../../shared/workflow-n8n-review-task'
import type { WorkflowReviewDispatchIntent } from '../../shared/agent-studio/workflow-review-intent'
import type { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import type { WorkflowReviewExecutionReader } from '../workflow/workflow-review-execution-reader'

type Dependencies = {
  kernel: CollaborationKernelRepository
  authority: WorkflowReviewExecutionReader
}
export function reviewTaskFeedbackError(error: unknown): string {
  return error instanceof Error && /^[a-z0-9_]+$/.test(error.message)
    ? error.message
    : 'n8n_review_feedback_unavailable'
}
export function requireN8nReviewTask(kernel: CollaborationKernelRepository, input: unknown) {
  const request = N8nReviewTaskIdSchema.parse(input)
  const initial = kernel.getWorkflowReviewIntentByContractRound(request.contractId, 0)
  if (!initial?.n8nTask) {
    throw new Error('n8n_review_task_not_found')
  }
  return initial
}
export function reviewTaskIntents(deps: Dependencies, initial: WorkflowReviewDispatchIntent) {
  return Array.from({ length: initial.maxRework + 1 }, (_, round) =>
    deps.kernel.getWorkflowReviewIntentByContractRound(initial.contractId, round)
  ).filter((intent) => intent !== null)
}
export function latestReviewTaskIntent(deps: Dependencies, initial: WorkflowReviewDispatchIntent) {
  return reviewTaskIntents(deps, initial).at(-1) ?? initial
}
export function readN8nReviewTaskView(
  deps: Dependencies,
  initial: WorkflowReviewDispatchIntent,
  error: string | null
): N8nReviewTaskView {
  const latest = latestReviewTaskIntent(deps, initial)
  const contract = deps.kernel.getWorkflowReviewContract(initial.contractId)
  const run = latest.workflowRunId ? deps.authority.get(latest.workflowRunId) : null
  const launch = latest.workflowRunId ? deps.kernel.getN8nReviewLaunch(latest.workflowRunId) : null
  return {
    contractId: initial.contractId,
    projectId: initial.n8nTask!.projectId,
    roomId: initial.roomId,
    title: initial.n8nTask!.definition.title,
    coordinatorAgentId: initial.coordinator.roomBinding.agentId,
    executorAgentId: initial.executorAgentId,
    reviewerAgentId: initial.reviewerAgentId,
    round: latest.round,
    maxRework: initial.maxRework,
    intentStatus: latest.status,
    workflowRunId: latest.workflowRunId ?? null,
    runStatus: run?.status ?? null,
    contractStatus: contract?.status ?? null,
    workflowId: launch?.execution?.workflowId ?? null,
    executionId: launch?.execution?.executionId ?? null,
    engineConnectionId: launch?.engineConnectionId ?? null,
    error:
      error ??
      (run?.status === 'completed' &&
      !initial.ticketTask &&
      (!contract || contract.workflowRunId !== latest.workflowRunId)
        ? 'n8n_review_promotion_required'
        : null),
    ...(initial.ticketTask
      ? {
          ticketId: initial.ticketTask.ticketId,
          ticketState: latest.ticketState,
          ticketHistory: reviewTaskIntents(deps, initial).map((entry) => ({
            round: entry.round,
            state: entry.ticketState ?? null,
            workflowRunId: entry.workflowRunId ?? null
          }))
        }
      : {})
  }
}

/** A notification asks the authenticated coordinator to act; it never impersonates a role. */
export function reviewTaskNotification(deps: Dependencies, initial: WorkflowReviewDispatchIntent) {
  const latest = latestReviewTaskIntent(deps, initial)
  const contract = deps.kernel.getWorkflowReviewContract(initial.contractId)
  const title = initial.n8nTask!.definition.title
  const grantId = initial.n8nTask?.coordinatorGrantId
  let command: { name: string; input: Record<string, unknown> } | null = null
  let phase: string = contract?.status ?? latest.status
  if (contract?.status === 'delivered') {
    return null
  } // Existing native delivery already supplies Room feedback.
  if (!contract && latest.status === 'pending') {
    command = {
      name: 'workflow_review_dispatch_round',
      input: {
        contractId: initial.contractId,
        round: 0,
        grantId,
        idempotencyKey: `${initial.contractId}:round:0`
      }
    }
  } else if (
    contract?.status === 'rework_requested' &&
    contract.reworkCount <= contract.maxRework
  ) {
    if (latest.round < contract.reworkCount || latest.status === 'pending') {
      command = {
        name: 'workflow_review_dispatch_round',
        input: {
          contractId: initial.contractId,
          round: contract.reworkCount,
          grantId,
          idempotencyKey: `${initial.contractId}:round:${contract.reworkCount}`
        }
      }
      phase = 'rework_requested'
    } else {
      phase = latest.status
    }
  } else if (contract?.status === 'accepted') {
    command = {
      name: 'workflow_review_deliver',
      input: {
        contractId: initial.contractId,
        grantId,
        idempotencyKey: `${initial.contractId}:deliver`
      }
    }
  }
  const run = latest.workflowRunId ? deps.authority.get(latest.workflowRunId) : null
  if (run && ['failed', 'blocked', 'cancelled'].includes(run.status)) {
    command = null
    phase = run.status
  } else if (
    run?.status === 'completed' &&
    (!contract || contract.workflowRunId !== latest.workflowRunId)
  ) {
    command = null
    phase = 'review_unresolved'
  }
  const round =
    command?.name === 'workflow_review_dispatch_round' ? command.input.round : latest.round
  return {
    key: `${initial.contractId}:${phase}:${String(round)}`,
    wake: Boolean(command),
    body: `Task: ${title}\nProject: ${initial.n8nTask!.projectId}\nContract: ${initial.contractId}\nPhase: ${phase}; round: ${String(round)}.\n${
      command
        ? `The operator authorized this assigned workflow. Call ${command.name} with exactly ${JSON.stringify(command.input)}. ` +
          'Use the existing native Room tool. Do not execute the assigned work yourself. Report the tool result to this Room; later review outcomes will arrive as separate notifications.'
        : 'Workflow execution and review evidence remain with their existing owners. A failed or uncertain execution must be inspected; do not dispatch it again blindly.'
    }`
  }
}
