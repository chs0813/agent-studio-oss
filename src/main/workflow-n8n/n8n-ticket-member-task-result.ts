import { latestReviewTaskIntent } from './n8n-review-task-feedback'
import { workflowReviewVerdictReasons } from '../../shared/agent-studio/workflow-review-verdict'
import { isDeepStrictEqual } from 'node:util'
import type { N8nReviewTaskDependencies } from './n8n-review-task-service'
import type { WorkflowReviewDispatchIntent } from '../../shared/agent-studio/workflow-review-intent'
import { TicketMemberTaskResultSchema } from '../../shared/studio-ticket-member-task'
import { assertWorkflowReviewEvidenceScope } from '../workflow/workflow-review-evidence'

/** Read the original native completion and materialized output; caller text cannot be a result. */
export function reconcileTicketMemberResult(
  deps: N8nReviewTaskDependencies,
  initial: WorkflowReviewDispatchIntent
) {
  let intent = latestReviewTaskIntent(deps, initial)
  if (intent.ticketState?.phase !== 'running' || !intent.workflowRunId) {
    return intent
  }
  if (intent.status === 'claimed' || intent.status === 'uncertain') {
    intent = deps.dispatcher.reconcile(intent.intentId)
  }
  const run = deps.authority.get(intent.workflowRunId!)
  const now = (deps.now?.() ?? new Date()).toISOString()
  if (run && ['failed', 'blocked', 'cancelled'].includes(run.status)) {
    const failureReason = (
      run.nodes.find((entry) => entry.nodeId === 'executor') ?? run.nodes[0]
    )?.failureReason?.slice(0, 240)
    return deps.kernel.updateTicketMemberTaskState(
      intent.intentId,
      {
        ...intent.ticketState!,
        phase: run.status === 'cancelled' ? 'cancelled' : 'failed',
        ...(failureReason ? { failureReason } : {})
      },
      now
    )
  }
  if (run?.status !== 'completed') {
    return intent
  }
  const identity = deps.authority.getExecutionIdentity(run.workflowRunId)
  if (
    !identity ||
    run.workflowRunId !== intent.workflowRunId ||
    run.definition.workflowId !== intent.workflowId ||
    identity.correlationId !== intent.correlationId ||
    run.correlationId !== intent.correlationId ||
    identity.executionPlanHash !== intent.executionPlanHash ||
    run.executionPlanHash !== intent.executionPlanHash ||
    identity.definitionVersion !== intent.definitionVersion ||
    run.definitionVersion !== intent.definitionVersion ||
    !isDeepStrictEqual(run.definition, intent.n8nTask?.definition)
  ) {
    throw new Error('studio_task_result_run_mismatch')
  }
  const node = run.nodes.find((entry) => entry.nodeId === 'executor')
  const value = node?.valueRefs?.[0]
  if (!value) {
    throw new Error('studio_task_result_missing')
  }
  assertWorkflowReviewEvidenceScope({
    refId: value.refId,
    executorAgentId: intent.executorAgentId,
    workflowRun: run,
    repository: deps.kernel,
    readNodeIdentity: (runId, nodeId) => deps.authority.getNodeExecutionIdentity(runId, nodeId)
  })
  const result = TicketMemberTaskResultSchema.parse(value.value)
  const evidence =
    intent.ticketTask?.mode === 'native_review'
      ? deps.dispatcher.readVerdictEvidence(intent.intentId)
      : null
  return deps.kernel.updateTicketMemberTaskState(
    intent.intentId,
    {
      ...intent.ticketState,
      phase: intent.ticketState?.notes?.some(
        (note) => note.direction === 'executor' && ['pending', 'submitting'].includes(note.status)
      )
        ? 'waiting_followup'
        : 'awaiting_lead',
      result: { refId: value.refId, value: result },
      ...(evidence
        ? {
            review: {
              refId: evidence.reviewRefId,
              verdict: evidence.verdict.decision,
              ...(evidence.verdict.decision === 'rework'
                ? { reasons: workflowReviewVerdictReasons(evidence.verdict) ?? undefined }
                : {})
            }
          }
        : {})
    },
    now
  )
}
