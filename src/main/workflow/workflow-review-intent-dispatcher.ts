import { launchReviewIntent } from './workflow-review-intent-launch'
import {
  dispatchTicketReviewIntent,
  type TicketReviewDispatch
} from './workflow-review-ticket-dispatch'
import {
  prepareWorkflowReviewReworkIntent,
  type WorkflowReviewReworkIntentInput
} from './workflow-review-rework-intent'
import { readWorkflowReviewVerdictEvidence } from './workflow-review-verdict-evidence'
import { readWorkflowReviewInputEvidence } from './workflow-review-input-evidence'
import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { WorkflowReviewDispatchIntentCreateSchema } from '../../shared/agent-studio/workflow-review-intent'
import type { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import type { RoomWorkflowReviewRoundHandler } from '../room-v2/room-v2-workflow-review-tool'
import type { ManagedAgentSource } from '../startup/studio-orchestration-runtime'
import type { N8nWorkflowReviewAuthority } from '../workflow-n8n/n8n-workflow-review-authority'
import type { WorkflowReviewExecutionReader } from './workflow-review-execution-reader'
import { prepareReviewIntentPlan } from './workflow-review-intent-policy'
import { buildWorkflowReviewNativePromotion } from './workflow-review-native-promotion'
import { buildWorkflowReviewRoundInput } from './workflow-review-round-input'
import { writeWorkflowReviewDelivery } from './workflow-review-delivery-writer'
import type { WorkflowReviewPreparedRun } from './workflow-review-prepared-run'
import type { NativeWorkflowNodeExecution } from '../workflow-v2/native-workflow-execution-binding-repository'

export type WorkflowReviewDispatchDependencies = {
  kernel: CollaborationKernelRepository
  authority: WorkflowReviewExecutionReader & {
    startPrepared(
      input: WorkflowReviewPreparedRun,
      assertCurrent?: () => void,
      admittedTargets?: ReadonlyMap<string, NativeWorkflowNodeExecution>
    ): ReturnType<N8nWorkflowReviewAuthority['startPrepared']>
    assertAdmissionAvailable?: () => Promise<void>
    resumePreparation?: (runId: string, assertCurrent?: () => void) => Promise<void>
  }
  agents: ManagedAgentSource
  now?: () => Date
}

/** Main-owned dispatch and evidence-gated promotion; never certifies delivery. */
export class WorkflowReviewIntentDispatcher {
  constructor(private readonly deps: WorkflowReviewDispatchDependencies) {}

  prepare(input: unknown) {
    const intent = WorkflowReviewDispatchIntentCreateSchema.parse(input)
    prepareReviewIntentPlan(intent, this.deps.kernel, this.deps.agents)
    return this.deps.kernel.createWorkflowReviewIntent(intent)
  }

  prepareReworkRound(input: WorkflowReviewReworkIntentInput) {
    return prepareWorkflowReviewReworkIntent(input, {
      ...this.deps,
      timestamp: () => this.timestamp()
    })
  }

  dispatch: RoomWorkflowReviewRoundHandler = async ({ request, authorization, assertCurrent }) => {
    assertCurrent()
    // A rework round has no intent until main opens it, and the coordinator is the only party that
    // can ask for one. Main still owns the identity: `prepareReworkRound` derives the round number
    // from the durable contract (`reworkCount`), so the caller's `round` is only a cross-check
    // against that derivation — a coordinator cannot invent a round the contract has not authorized.
    if (request.round > 0) {
      const existing = this.deps.kernel.getWorkflowReviewIntentByContractRound(
        request.contractId,
        request.round
      )
      if (!existing) {
        this.prepareReworkRound({
          contractId: request.contractId,
          idempotencyKey: request.idempotencyKey,
          coordinator: authorization
        })
      }
    }
    const intent = this.deps.kernel.getWorkflowReviewIntentByContractRound(
      request.contractId,
      request.round
    )
    // The round must exist after the open above. `expectedDraftRefId` is main's own value, read
    // back off the durable intent — a caller never supplies it, for round 0 or a rework round. If a
    // coordinator *does* send one it must match what main derived, or the caller is addressing a
    // different draft than the run is bound to.
    if (
      !intent ||
      (intent.round > 0 &&
        request.expectedDraftRefId !== undefined &&
        request.expectedDraftRefId !== intent.expectedDraftRefId)
    ) {
      throw new Error('room_review_intent_required')
    }
    if (
      intent.roomId !== authorization.roomId ||
      intent.coordinator.actorId !== `studio:managed-agent:${authorization.agentId}` ||
      intent.coordinator.systemId !== authorization.provider ||
      intent.coordinator.sessionId !== authorization.sessionId ||
      !isDeepStrictEqual(intent.coordinator.roomBinding, {
        agentId: authorization.agentId,
        membershipEpoch: authorization.membershipEpoch,
        capabilityEpoch: authorization.capabilityEpoch,
        claimId: authorization.claimId,
        ownerRef: authorization.ownerRef
      })
    ) {
      throw new Error('room_review_coordinator_denied')
    }
    const grant = this.deps.kernel.getGrant(authorization.grantId)
    for (const action of ['task.dispatch', 'workflow.advance'] as const) {
      if (
        !this.deps.kernel.authorizeGrant({
          grantId: authorization.grantId,
          subjectAgentId: authorization.agentId,
          scope: { kind: 'room', id: intent.roomId },
          action,
          at: this.timestamp()
        }).allowed
      ) {
        throw new Error('room_review_grant_denied')
      }
    }
    if (!grant || grant.versionHash !== authorization.grantVersion) {
      throw new Error('room_review_grant_denied')
    }
    if (intent.status !== 'pending') {
      if (!intent.workflowRunId || intent.claimIdempotencyKey !== request.idempotencyKey) {
        throw new Error('room_review_intent_claim_conflict')
      }
      if (
        !this.deps.authority.getExecutionIdentity(intent.workflowRunId) &&
        intent.n8nTask?.definition.nodes.some(
          (node) => node.task?.nativeSessionMode === 'isolated'
        ) &&
        this.deps.authority.resumePreparation
      ) {
        await this.deps.authority.resumePreparation(intent.workflowRunId, assertCurrent)
      }
      const identity = this.deps.authority.getExecutionIdentity(intent.workflowRunId)
      const run = this.deps.authority.get(intent.workflowRunId)
      if (
        !identity ||
        !run ||
        run.workflowRunId !== intent.workflowRunId ||
        run.definition.workflowId !== intent.workflowId ||
        identity.correlationId !== intent.correlationId ||
        identity.definitionVersion !== intent.definitionVersion ||
        identity.executionPlanHash !== intent.executionPlanHash
      ) {
        throw new Error('room_review_round_reconcile_required')
      }
      assertCurrent()
      if (intent.status === 'uncertain' || intent.status === 'claimed') {
        this.deps.kernel.transitionWorkflowReviewIntent({
          intentId: intent.intentId,
          workflowRunId: intent.workflowRunId,
          expected: intent.status,
          next: 'dispatched',
          updatedAt: this.timestamp()
        })
      }
      return { workflowRunId: intent.workflowRunId, replayed: true }
    }
    const prepared = prepareReviewIntentPlan(intent, this.deps.kernel, this.deps.agents)
    const workflowRunId = reviewRunId(intent.intentId)
    if (this.deps.authority.get(workflowRunId)) {
      throw new Error('room_review_run_collision')
    }
    // Derive the round input before the claim: it is a pure read of the predecessor's verified
    // evidence, and if that evidence is unavailable the round must fail closed *before* it is
    // claimed, so the intent stays pending and retryable instead of parked in a claimed state
    // that only reconciliation could resolve.
    const roundInput = buildWorkflowReviewRoundInput({
      intent,
      kernel: this.deps.kernel,
      authority: this.deps.authority
    })
    await this.deps.authority.assertAdmissionAvailable?.()
    assertCurrent()
    return launchReviewIntent({
      deps: this.deps,
      intent,
      prepared,
      workflowRunId,
      roundInput,
      authorization,
      idempotencyKey: request.idempotencyKey,
      assertCurrent
    })
  }

  dispatchTicket(input: TicketReviewDispatch) {
    return dispatchTicketReviewIntent(this.deps, input)
  }

  /** Recover only an already authenticated execution identity. Never repeat dispatch. */
  reconcile(intentId: string) {
    const intent = this.deps.kernel.getWorkflowReviewIntent(intentId)
    const runId = intent?.workflowRunId
    const identity = runId && this.deps.authority.getExecutionIdentity(runId)
    const run = runId && this.deps.authority.get(runId)
    if (
      !intent ||
      !runId ||
      !identity ||
      !run ||
      run.definition.workflowId !== intent.workflowId ||
      identity.correlationId !== intent.correlationId ||
      identity.definitionVersion !== intent.definitionVersion ||
      identity.executionPlanHash !== intent.executionPlanHash
    ) {
      throw new Error('room_review_round_reconcile_required')
    }
    if (intent.status === 'claimed' || intent.status === 'uncertain') {
      return this.deps.kernel.transitionWorkflowReviewIntent({
        intentId,
        workflowRunId: runId,
        expected: intent.status,
        next: 'dispatched',
        updatedAt: this.timestamp()
      }).intent
    }
    return intent
  }

  /**
   * Main-only promotion of a completed authenticated native round into the durable review
   * contract. The store never authenticates; this owner verifies evidence immediately before.
   */
  promote(intentId: string) {
    const intent = this.deps.kernel.getWorkflowReviewIntent(intentId)
    const evidence = readWorkflowReviewVerdictEvidence({
      intentId,
      kernel: this.deps.kernel,
      authority: this.deps.authority
    })
    return this.deps.kernel.promoteNativeWorkflowReview(
      buildWorkflowReviewNativePromotion({
        intentId,
        // Read back from the durable intent, never from the caller's own argument.
        ...(intent?.expectedDraftRefId ? { expectedDraftRefId: intent.expectedDraftRefId } : {}),
        evidence,
        kernel: this.deps.kernel,
        authority: this.deps.authority,
        agents: this.deps.agents
      })
    )
  }

  deliver(input: {
    contractId: string
    actorId: string
    idempotencyKey: string
    transitionedAt: string
    expectedDraftRefId?: string
  }) {
    return writeWorkflowReviewDelivery(this.deps, input)
  }

  readVerdictEvidence(intentId: string) {
    return readWorkflowReviewVerdictEvidence({
      intentId,
      kernel: this.deps.kernel,
      authority: this.deps.authority
    })
  }

  readInputEvidence(intentId: string) {
    return readWorkflowReviewInputEvidence({
      intentId,
      kernel: this.deps.kernel,
      authority: this.deps.authority
    })
  }

  private timestamp(): string {
    return (this.deps.now?.() ?? new Date()).toISOString()
  }
}

/** Derived from the intent id, so each rework round is its own durable run identity. */
function reviewRunId(intentId: string): string {
  return `review-intent:${createHash('sha256').update(intentId).digest('hex')}`
}
