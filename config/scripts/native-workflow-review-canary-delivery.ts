import { setTimeout as delay } from 'node:timers/promises'
import type { CollaborationKernelRepository } from '../../src/main/collaboration-kernel/collaboration-kernel-repository'
import { reviewCanaryCoordinatorToolPrompt } from './native-workflow-review-canary-coordinator-prompt'
import type { RoomV2Event } from '../../src/shared/room-v2-types'

export function requireSingleReviewCanaryToolCall(
  calls: { agentId: string; tool: string }[],
  agentId: string,
  tool: string,
  error: string
): number {
  const count = calls.filter((entry) => entry.agentId === agentId && entry.tool === tool).length
  if (count !== 1) {
    throw new Error(error)
  }
  return count
}

export async function deliverReviewCanaryContract(input: {
  kernel: Pick<CollaborationKernelRepository, 'getWorkflowReviewContract'>
  delivery: { deliver: (event: RoomV2Event) => Promise<unknown> }
  waitForReply: (event: RoomV2Event) => Promise<unknown>
  send: (body: string, id: string) => RoomV2Event
  toolCalls: { agentId: string; tool: string }[]
  coordinatorId: string
  contractId: string
  grantId: string
  runId: number
}) {
  const accepted = input.kernel.getWorkflowReviewContract(input.contractId)
  if (accepted?.status !== 'accepted' || !accepted.acceptedDraftRefId) {
    throw new Error('canary_delivery_requires_accepted_artifact')
  }
  const tool = 'workflow_review_deliver'
  const key = `review-final-delivery-${input.runId}`
  const args = { contractId: input.contractId, grantId: input.grantId, idempotencyKey: key }
  const event = input.send(reviewCanaryCoordinatorToolPrompt(tool, args, 'REVIEWDELIVERED'), key)
  await input.delivery.deliver(event)
  await input.waitForReply(event)
  const deadline = Date.now() + 60_000
  while (Date.now() < deadline) {
    const contract = input.kernel.getWorkflowReviewContract(input.contractId)
    if (contract?.status === 'delivered') {
      if (!contract.deliveryRefId || contract.acceptedDraftRefId !== accepted.acceptedDraftRefId) {
        throw new Error('canary_delivery_artifact_mismatch')
      }
      requireSingleReviewCanaryToolCall(
        input.toolCalls,
        input.coordinatorId,
        tool,
        'canary_delivery_tool_cardinality'
      )
      return contract
    }
    await delay(100)
  }
  throw new Error('canary_review_not_delivered')
}
