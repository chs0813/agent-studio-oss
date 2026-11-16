import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { RoomV2Event } from '../../src/shared/room-v2-types'
import { nativeFixture } from '../../src/main/workflow/workflow-review-intent-native.fixture'
import { reviewDeliveryHandler } from '../../src/main/workflow/workflow-review-delivery-handler'
import { deliverReviewCanaryContract } from './native-workflow-review-canary-delivery'
import { dispatchReviewCanaryIntent } from './native-workflow-review-canary-dispatch'

let fixture: ReturnType<typeof nativeFixture>
beforeEach(() => {
  fixture = nativeFixture()
})
afterEach(() => {
  fixture.db.close()
  fixture.f.closeKernel()
})

function event(body: string, idempotencyKey: string): RoomV2Event {
  return {
    schemaVersion: 2,
    id: 'event',
    sequence: 1,
    roomId: 'room',
    type: 'message',
    actor: { kind: 'operator', id: 'operator' },
    correlationId: 'correlation',
    createdAt: '2026-10-01T00:00:00.000Z',
    body,
    idempotencyKey
  }
}

it('waits for the completed Room reply before requiring the initial native tool call', async () => {
  const toolCalls: { agentId: string; tool: string }[] = []
  const result = await dispatchReviewCanaryIntent({
    delivery: { deliver: async () => undefined },
    waitForReply: async () => {
      await Promise.resolve()
      toolCalls.push({ agentId: 'coordinator', tool: 'workflow_review_dispatch_round' })
    },
    send: event,
    toolCalls,
    coordinatorId: 'coordinator',
    contractId: 'contract',
    grantId: 'grant',
    runId: 1,
    intentId: 'intent'
  })
  expect(result.count).toBe(1)
})

function input() {
  const toolCalls: { agentId: string; tool: string }[] = []
  const handler = reviewDeliveryHandler(fixture.dispatcher)
  return {
    kernel: fixture.f.kernel,
    waitForReply: vi.fn(async () => 'completed'),
    delivery: {
      deliver: vi.fn(async () => {
        handler({
          request: {
            contractId: 'contract',
            grantId: 'grant',
            idempotencyKey: 'review-final-delivery-1'
          },
          authorization: fixture.f.call.authorization,
          assertCurrent: () => {}
        })
        toolCalls.push({ agentId: 'coordinator', tool: 'workflow_review_deliver' })
      })
    },
    send: event,
    toolCalls,
    coordinatorId: 'coordinator',
    contractId: 'contract',
    grantId: 'grant',
    runId: 1
  }
}

async function accept() {
  fixture.dispatcher.prepare(fixture.f.intent)
  const { workflowRunId } = await fixture.dispatcher.dispatch(fixture.f.call)
  await vi.waitFor(() => expect(fixture.authority.get(workflowRunId)?.status).toBe('completed'))
  return fixture.dispatcher.promote('intent').contract
}

it('requires an accepted artifact before asking the coordinator to deliver', async () => {
  const request = input()
  await expect(deliverReviewCanaryContract(request)).rejects.toThrow(
    'canary_delivery_requires_accepted_artifact'
  )
  expect(request.delivery.deliver).not.toHaveBeenCalled()
})

it('reports only the delivered accepted version through the production writer', async () => {
  const accepted = await accept()
  const request = input()
  const result = await deliverReviewCanaryContract(request)
  expect(request.waitForReply).toHaveBeenCalledTimes(1)
  expect(result).toMatchObject({ status: 'delivered', acceptedDraftRefId: accepted.draftRefId })
  expect(result.deliveryRefId).toBeTruthy()
  expect(fixture.provider.sends).toHaveLength(2)
})

it('does not report success when the final Room reply failed to persist', async () => {
  await accept()
  const request = input()
  request.waitForReply.mockRejectedValue(new Error('canary_delivery_failed'))
  await expect(deliverReviewCanaryContract(request)).rejects.toThrow('canary_delivery_failed')
})

it('rejects a delivered contract without exactly one coordinator delivery tool call', async () => {
  await accept()
  const request = input()
  request.toolCalls.push({ agentId: 'coordinator', tool: 'workflow_review_deliver' })
  await expect(deliverReviewCanaryContract(request)).rejects.toThrow(
    'canary_delivery_tool_cardinality'
  )
})
