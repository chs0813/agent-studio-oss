import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  assertWorkflowReviewDeliveryCertification,
  certifyWorkflowReviewDelivery,
  workflowReviewDeliveryRefId
} from './workflow-review-delivery-certification'
import type { WorkflowReviewContract } from '../../shared/agent-studio/workflow-review-contract'
import type { WorkflowReviewDispatchIntent } from '../../shared/agent-studio/workflow-review-intent'
import { nativeFixture } from './workflow-review-intent-native.fixture'

let fixture: ReturnType<typeof nativeFixture>
beforeEach(() => {
  fixture = nativeFixture()
})
afterEach(() => {
  vi.restoreAllMocks()
  fixture.db.close()
  fixture.f.closeKernel()
})

function acceptedContract(overrides: Partial<WorkflowReviewContract> = {}): WorkflowReviewContract {
  return {
    schemaVersion: 1,
    contractId: 'contract',
    workflowRunId: 'run-1',
    workflowId: 'workflow',
    roomId: 'room',
    participants: {
      coordinator: { actorId: 'studio:local-user', systemId: 'studio', sessionId: 'local' },
      executor: {
        actorId: 'studio:managed-agent:exec',
        systemId: 'codex',
        sessionId: 'exec-session'
      },
      reviewer: {
        actorId: 'studio:managed-agent:review',
        systemId: 'grok',
        sessionId: 'review-session'
      }
    },
    status: 'accepted',
    draftRefId: 'draft',
    initialDraftRefId: 'draft',
    acceptedDraftRefId: 'draft',
    reviewRefId: 'review',
    reworkRefIds: [],
    reworkCount: 0,
    maxRework: 2,
    createdAt: '2026-09-27T12:00:00.000+08:00',
    updatedAt: '2026-09-27T12:02:00.000+08:00',
    ...overrides
  }
}

function intent(
  round = 0,
  status: WorkflowReviewDispatchIntent['status'] = 'dispatched',
  workflowRunId = 'run-1',
  agents: Partial<Pick<WorkflowReviewDispatchIntent, 'executorAgentId' | 'reviewerAgentId'>> = {}
): WorkflowReviewDispatchIntent {
  return {
    ...fixture.f.intent,
    schemaVersion: 1,
    intentId: `intent-${round}`,
    round,
    status,
    workflowRunId,
    executorAgentId: 'exec',
    reviewerAgentId: 'review',
    updatedAt: fixture.f.intent.createdAt,
    ...agents
  }
}

function check(contract = acceptedContract(), intents = [intent()]) {
  vi.spyOn(fixture.f.kernel, 'listWorkflowReviewIntents').mockReturnValue(intents)
  return certifyWorkflowReviewDelivery({ contract, kernel: fixture.f.kernel })
}

describe('workflow review delivery boundaries', () => {
  it('refuses dispatched-only history without host completion evidence', () => {
    expect(check()).toEqual({
      certified: false,
      reason: 'workflow_review_delivery_native_evidence_unavailable'
    })
  })

  it('derives a stable reference without claiming delivery occurred', () => {
    expect(workflowReviewDeliveryRefId('contract')).toBe('workflow-delivery:contract')
  })

  it.each(['draft', 'in_review', 'rework_requested', 'delivered'] as const)(
    'refuses a %s contract',
    (status) => {
      expect(check(acceptedContract({ status }))).toEqual({
        certified: false,
        reason: 'workflow_review_delivery_not_accepted'
      })
    }
  )

  it.each([undefined, 'other'])('requires the accepted draft, not %s', (acceptedDraftRefId) => {
    expect(check(acceptedContract({ acceptedDraftRefId }))).toEqual({
      certified: false,
      reason: 'workflow_review_delivery_draft_unbound'
    })
  })

  it('requires a gapless, bounded sequence beginning at round zero', () => {
    for (const intents of [
      [],
      [intent(1)],
      [intent(0), intent(2)],
      [intent(0), intent(1), intent(2), intent(3)]
    ]) {
      expect(check(acceptedContract(), intents)).toEqual({
        certified: false,
        reason: 'workflow_review_delivery_intent_sequence_incomplete'
      })
    }
  })

  it.each(['pending', 'claimed', 'uncertain'] as const)('refuses a %s intent', (status) => {
    expect(check(acceptedContract(), [intent(0, status)])).toEqual({
      certified: false,
      reason: 'workflow_review_delivery_turn_unauthenticated'
    })
  })

  it('requires the accepting run to be the current contract run', () => {
    expect(check(acceptedContract(), [intent(0, 'dispatched', 'other-run')])).toEqual({
      certified: false,
      reason: 'workflow_review_delivery_run_unbound'
    })
  })

  it('allows earlier runs to differ after acceptance clears the rework counter', () => {
    expect(
      check(acceptedContract({ workflowRunId: 'run-round-1', reworkCount: 0, reworkRefIds: [] }), [
        intent(0, 'dispatched', 'run-round-0'),
        intent(1, 'dispatched', 'run-round-1')
      ])
    ).toEqual({ certified: false, reason: 'workflow_review_delivery_native_evidence_unavailable' })
  })

  it('keeps producer and reviewer distinct and fixed across rounds', () => {
    for (const intents of [
      [intent(0, 'dispatched', 'run-1', { reviewerAgentId: 'exec' })],
      [intent(0), intent(1, 'dispatched', 'run-1', { reviewerAgentId: 'other' })],
      [intent(0), intent(1, 'dispatched', 'run-1', { executorAgentId: 'other' })]
    ]) {
      expect(check(acceptedContract(), intents)).toEqual({
        certified: false,
        reason: 'workflow_review_delivery_roles_not_distinct'
      })
    }
  })

  it('requires an independent review reference', () => {
    expect(check(acceptedContract({ reviewRefId: undefined }))).toEqual({
      certified: false,
      reason: 'workflow_review_delivery_review_unbound'
    })
  })

  it('surfaces the specific refusal through the assert boundary', () => {
    expect(() =>
      assertWorkflowReviewDeliveryCertification({
        certified: false,
        reason: 'workflow_review_delivery_turn_unauthenticated'
      })
    ).toThrow('workflow_review_delivery_turn_unauthenticated')
  })
})
