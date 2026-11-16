import {
  type deliverReviewCanaryContract,
  requireSingleReviewCanaryToolCall
} from './native-workflow-review-canary-delivery'
import { reviewCanaryCoordinatorToolPrompt } from './native-workflow-review-canary-coordinator-prompt'

export async function dispatchReviewCanaryIntent(
  input: Pick<
    Parameters<typeof deliverReviewCanaryContract>[0],
    | 'delivery'
    | 'waitForReply'
    | 'send'
    | 'toolCalls'
    | 'coordinatorId'
    | 'contractId'
    | 'grantId'
    | 'runId'
  > & { intentId: string }
) {
  const toolName = 'workflow_review_dispatch_round'
  const event = input.send(
    reviewCanaryCoordinatorToolPrompt(
      toolName,
      {
        contractId: input.contractId,
        round: 0,
        grantId: input.grantId,
        idempotencyKey: input.intentId
      },
      'REVIEWDISPATCHED'
    ),
    `review-dispatch-${input.runId}`
  )
  await input.delivery.deliver(event)
  await input.waitForReply(event)
  const count = requireSingleReviewCanaryToolCall(
    input.toolCalls,
    input.coordinatorId,
    toolName,
    'canary_review_tool_cardinality'
  )
  return { toolName, event, count }
}
