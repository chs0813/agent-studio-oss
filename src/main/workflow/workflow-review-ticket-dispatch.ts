import { createHash } from 'node:crypto'
import { WorkflowReviewRoundCoordinatorSchema } from '../../shared/agent-studio/workflow-review-round'
import type { z } from 'zod'
import type { WorkflowReviewDispatchDependencies } from './workflow-review-intent-dispatcher'
import { prepareReviewIntentPlan } from './workflow-review-intent-policy'
import { launchReviewIntent } from './workflow-review-intent-launch'
import { workflowReviewInitialRoundInput } from '../../shared/agent-studio/workflow-review-round-input'
import { workflowPromptHash } from './workflow-prompt-evidence'
import { formatPromptValue } from './workflow-data-plane-utils'

export const TicketTaskCoordinatorSchema = WorkflowReviewRoundCoordinatorSchema.omit({
  grantId: true,
  grantVersion: true
})
export type TicketTaskHost = {
  authorization: z.infer<typeof TicketTaskCoordinatorSchema>
  assertCurrent(): void
}
export type TicketReviewDispatch = TicketTaskHost & { intentId: string }

/** Only the ticket owner calls this after checking the current appointment and open ticket. */
export async function dispatchTicketReviewIntent(
  deps: WorkflowReviewDispatchDependencies,
  input: TicketReviewDispatch
) {
  input.assertCurrent()
  const intent = deps.kernel.getWorkflowReviewIntent(input.intentId)
  if (!intent?.ticketTask) {
    throw new Error('studio_task_not_found')
  }
  const coordinator = intent.coordinator
  const source = TicketTaskCoordinatorSchema.parse(input.authorization)
  if (
    source.agentId !== coordinator.roomBinding.agentId ||
    source.provider !== coordinator.systemId ||
    source.roomId !== intent.roomId ||
    source.sessionId !== coordinator.sessionId ||
    source.ownerRef !== coordinator.roomBinding.ownerRef ||
    source.claimId !== coordinator.roomBinding.claimId ||
    source.membershipEpoch !== coordinator.roomBinding.membershipEpoch ||
    source.capabilityEpoch !== coordinator.roomBinding.capabilityEpoch
  ) {
    throw new Error('studio_task_caller_changed')
  }
  if (intent.status !== 'pending') {
    if (intent.status !== 'dispatched' || !intent.workflowRunId) {
      throw new Error('room_review_round_reconcile_required')
    }
    return { workflowRunId: intent.workflowRunId, replayed: true }
  }
  const prepared = prepareReviewIntentPlan(intent, deps.kernel, deps.agents)
  const workflowRunId = `review-intent:${createHash('sha256').update(intent.intentId).digest('hex')}`
  if (deps.authority.get(workflowRunId)) {
    throw new Error('room_review_run_collision')
  }
  let roundInput = workflowReviewInitialRoundInput()
  if (intent.round > 0) {
    const predecessor = deps.kernel.getWorkflowReviewIntentByContractRound(
      intent.contractId,
      intent.round - 1
    )
    const state = predecessor?.ticketState
    if (!state?.result || state.decision?.verdict !== 'rework') {
      throw new Error('studio_task_rework_evidence_missing')
    }
    const reviewRefId = `${predecessor!.intentId}:lead-decision`
    deps.kernel.putReference({
      schemaVersion: 1,
      refId: reviewRefId,
      kind: 'inline_json',
      scope: { kind: 'task', id: intent.contractId },
      value: state.decision
    })
    roundInput = {
      round: intent.round,
      previousDraftRefId: state.result.refId,
      previousDraftSha256: workflowPromptHash(formatPromptValue(state.result.value), 'value'),
      reviewRefId,
      decision: 'rework',
      reasons: state.decision.note
    }
  }
  await deps.authority.assertAdmissionAvailable?.()
  input.assertCurrent()
  return launchReviewIntent({
    deps,
    intent,
    prepared,
    workflowRunId,
    roundInput,
    authorization: { ...source, ticketId: intent.ticketTask.ticketId },
    idempotencyKey: `${intent.intentId}:dispatch`,
    assertCurrent: input.assertCurrent
  })
}
