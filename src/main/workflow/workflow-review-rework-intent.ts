import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { WorkflowReviewDispatchIntentCreateSchema } from '../../shared/agent-studio/workflow-review-intent'
import type { WorkflowReviewRoundReservation } from '../../shared/agent-studio/workflow-review-round'
import type { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import type { ManagedAgentSource } from '../startup/studio-orchestration-runtime'
import { prepareReviewIntentPlan } from './workflow-review-intent-policy'

export type WorkflowReviewReworkIntentInput = {
  contractId: string
  idempotencyKey: string
  coordinator: WorkflowReviewRoundReservation['coordinator']
  createdAt?: string
}
type Dependencies = {
  kernel: CollaborationKernelRepository
  agents: ManagedAgentSource
  timestamp(): string
}

/** Main derives a rework round solely from its durable predecessor and current coordinator. */
export function prepareWorkflowReviewReworkIntent(
  input: WorkflowReviewReworkIntentInput,
  deps: Dependencies
) {
  const contract = deps.kernel.getWorkflowReviewContract(input.contractId)
  if (!contract) {
    throw new Error('workflow_review_contract_not_found')
  }
  const coordinator = input.coordinator
  if (
    contract.status !== 'rework_requested' ||
    // requestRework already counted this authorized round; equality is the final allowed round.
    contract.reworkCount > contract.maxRework ||
    !contract.reviewRefId ||
    !contract.draftRefId ||
    contract.participants.coordinator.actorId !== `studio:managed-agent:${coordinator.agentId}` ||
    contract.participants.coordinator.systemId !== coordinator.provider ||
    contract.participants.coordinator.sessionId !== coordinator.sessionId ||
    !isDeepStrictEqual(contract.participants.coordinator.roomBinding, {
      agentId: coordinator.agentId,
      membershipEpoch: coordinator.membershipEpoch,
      capabilityEpoch: coordinator.capabilityEpoch,
      claimId: coordinator.claimId,
      ownerRef: coordinator.ownerRef
    })
  ) {
    throw new Error('workflow_review_rework_request_mismatch')
  }
  const round = contract.reworkCount
  // A retry of the same key is a replay of the same round, not a second round: the store owns
  // that judgement, so the existing row is handed to create() instead of refused here.
  const existing = deps.kernel.getWorkflowReviewIntentByContractRound(contract.contractId, round)
  if (existing && existing.idempotencyKey !== input.idempotencyKey) {
    throw new Error('workflow_review_rework_round_exists')
  }
  const previous = deps.kernel.getWorkflowReviewIntentByContractRound(
    contract.contractId,
    round - 1
  )
  if (!previous?.workflowRunId) {
    throw new Error('workflow_review_rework_predecessor_missing')
  }
  const intent = WorkflowReviewDispatchIntentCreateSchema.parse({
    schemaVersion: 1,
    intentId: reworkIntentId(contract.contractId, round, input.idempotencyKey),
    contractId: contract.contractId,
    round,
    workflowId: contract.workflowId,
    ...(previous.n8nTask ? { n8nTask: previous.n8nTask } : {}),
    ...(previous.organizationTask ? { organizationTask: previous.organizationTask } : {}),
    definitionVersion: contract.workflowBinding?.definitionVersion ?? previous.definitionVersion,
    executionPlanHash: contract.workflowBinding?.executionPlanHash ?? previous.executionPlanHash,
    correlationId: contract.workflowBinding?.correlationId ?? previous.correlationId,
    roomId: contract.roomId ?? previous.roomId,
    coordinator: previous.coordinator,
    executorAgentId: previous.executorAgentId,
    reviewerAgentId: previous.reviewerAgentId,
    maxRework: contract.maxRework,
    expectedDraftRefId: contract.draftRefId,
    reworkReviewRefId: contract.reviewRefId,
    idempotencyKey: input.idempotencyKey,
    createdAt: input.createdAt ?? deps.timestamp()
  })
  prepareReviewIntentPlan(intent, deps.kernel, deps.agents)
  return deps.kernel.createWorkflowReviewIntent(intent)
}

/** Server-derived so a model-supplied selector can never choose a rework round identity. */
function reworkIntentId(contractId: string, round: number, idempotencyKey: string): string {
  return `rework:${createHash('sha256')
    .update([contractId, String(round), idempotencyKey].join(':'))
    .digest('hex')
    .slice(0, 40)}`
}
