import type {
  WorkflowReviewDispatchIntent,
  WorkflowReviewDispatchIntentClaim
} from '../../shared/agent-studio/workflow-review-intent'
import type { WorkflowReviewRoundInput } from '../../shared/agent-studio/workflow-review-round-input'
import type { WorkflowReviewDispatchDependencies } from './workflow-review-intent-dispatcher'
import type { prepareReviewIntentPlan } from './workflow-review-intent-policy'

/** The same durable claim/start/uncertain transition for grant and ticket admission. */
export async function launchReviewIntent(input: {
  deps: WorkflowReviewDispatchDependencies
  intent: WorkflowReviewDispatchIntent
  prepared: ReturnType<typeof prepareReviewIntentPlan>
  workflowRunId: string
  roundInput: WorkflowReviewRoundInput
  authorization: WorkflowReviewDispatchIntentClaim['coordinator']
  idempotencyKey: string
  assertCurrent(): void
}) {
  const { deps, intent, prepared, workflowRunId, roundInput, authorization, assertCurrent } = input
  const timestamp = () => (deps.now?.() ?? new Date()).toISOString()
  const claim = deps.kernel.claimWorkflowReviewIntent({
    intentId: intent.intentId,
    idempotencyKey: input.idempotencyKey,
    workflowRunId,
    claimedAt: timestamp(),
    coordinator: authorization
  })
  if (claim.replayed) {
    throw new Error('room_review_round_reconcile_required')
  }
  // Persist the round input under this run's identity before the run is driven. Round 0 is the
  // neutral value; a rework round is derived from the predecessor's verified verdict evidence, so
  // the executor can only ever see main-derived input. Idempotent and conflict-checked, so a
  // retried dispatch of the same key writes the same row and a different value is refused.
  deps.kernel.putWorkflowReviewRoundInput({
    workflowRunId,
    roundInput,
    createdAt: timestamp()
  })
  try {
    assertCurrent()
    await deps.authority.startPrepared(
      {
        ...prepared,
        request: {
          workflowId: intent.workflowId,
          version: intent.definitionVersion,
          workflowRunId,
          correlationId: intent.correlationId
        }
      },
      assertCurrent,
      prepared.admittedTargets
    )
    assertCurrent()
    const current = deps.kernel.getWorkflowReviewIntent(intent.intentId)
    if (current?.status === 'claimed') {
      deps.kernel.transitionWorkflowReviewIntent({
        intentId: intent.intentId,
        workflowRunId,
        expected: 'claimed',
        next: 'dispatched',
        updatedAt: timestamp()
      })
    } else if (current?.status !== 'dispatched') {
      throw new Error('room_review_round_reconcile_required')
    }
    return { workflowRunId, replayed: false }
  } catch (error) {
    // The caller only sees reconcile_required; keep the real cause for diagnosis.
    console.warn('[workflow-review] dispatch did not confirm start', {
      intentId: intent.intentId,
      workflowRunId,
      error: (error instanceof Error ? error.message : String(error)).slice(0, 500)
    })
    if (deps.kernel.getWorkflowReviewIntent(intent.intentId)?.status === 'claimed') {
      deps.kernel.transitionWorkflowReviewIntent({
        intentId: intent.intentId,
        workflowRunId,
        expected: 'claimed',
        next: 'uncertain',
        updatedAt: timestamp()
      })
    }
    throw new Error('room_review_round_reconcile_required', { cause: error })
  }
}
