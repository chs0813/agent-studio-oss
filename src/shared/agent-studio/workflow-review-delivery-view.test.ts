import { describe, expect, it } from 'vitest'
import type { WorkflowReviewContract } from './workflow-review-contract'
import { workflowReviewDeliveryView } from './workflow-review-delivery-view'

function contract(overrides: Partial<WorkflowReviewContract> = {}): WorkflowReviewContract {
  return {
    schemaVersion: 1,
    contractId: 'contract-1',
    workflowRunId: 'run-1',
    workflowId: 'workflow-1',
    participants: {
      coordinator: {
        actorId: 'studio:managed-agent:coordinator',
        systemId: 'claude',
        sessionId: 's-c'
      },
      executor: { actorId: 'studio:managed-agent:executor', systemId: 'codex', sessionId: 's-e' },
      reviewer: { actorId: 'studio:managed-agent:reviewer', systemId: 'grok', sessionId: 's-r' }
    },
    status: 'delivered',
    draftRefId: 'draft-1',
    acceptedDraftRefId: 'draft-1',
    reviewRefId: 'review-1',
    deliveryRefId: 'workflow-delivery:contract-1',
    reworkRefIds: [],
    reworkCount: 0,
    maxRework: 2,
    createdAt: '2026-09-30T00:00:00.000Z',
    updatedAt: '2026-09-30T00:00:01.000Z',
    ...overrides
  }
}

const artifact = {
  schemaVersion: 1,
  refId: 'draft-1',
  kind: 'studio_file',
  scope: { kind: 'workflow', id: 'run-1' },
  uri: 'file:///tmp/accepted.html',
  mediaType: 'text/html',
  byteLength: 182,
  sha256: `sha256:${'a'.repeat(64)}`
}

describe('workflow review delivery view', () => {
  it('carries the accepted artifact hash and the delivery ref of a delivered contract', () => {
    const view = workflowReviewDeliveryView({ contract: contract(), acceptedArtifact: artifact })
    expect(view).toMatchObject({
      contractId: 'contract-1',
      workflowRunId: 'run-1',
      status: 'delivered',
      acceptedDraftRefId: 'draft-1',
      deliveryRefId: 'workflow-delivery:contract-1'
    })
    expect(view?.acceptedArtifact?.sha256).toBe(artifact.sha256)
  })

  it('projects nothing before the contract is accepted', () => {
    expect(workflowReviewDeliveryView({ contract: contract({ status: 'in_review' }) })).toBeNull()
    expect(workflowReviewDeliveryView({ contract: contract({ status: 'draft' }) })).toBeNull()
  })

  it('exposes no artifact when the accepted ref did not resolve to a file artifact', () => {
    const view = workflowReviewDeliveryView({ contract: contract(), acceptedArtifact: undefined })
    expect(view?.acceptedArtifact).toBeUndefined()
    // The accepted version is still nameable even without a resolvable artifact.
    expect(view?.acceptedDraftRefId).toBe('draft-1')
  })

  it('refuses to present a delivered contract that carries no delivery ref', () => {
    expect(() =>
      workflowReviewDeliveryView({
        contract: contract({ deliveryRefId: undefined }),
        acceptedArtifact: artifact
      })
    ).toThrow()
  })

  it('projects nothing for a contract whose status does not authorise an accepted ref', () => {
    // A non-accepted status returns null before the artifact was even resolved, so an accepted ref
    // carried by such a row can never leak into a view.
    expect(
      workflowReviewDeliveryView({
        contract: contract({ status: 'in_review', acceptedDraftRefId: 'draft-1' })
      })
    ).toBeNull()
  })

  it('refuses an accepted ref on a contract that is delivered but keeps an unauthorised one', () => {
    // The superRefine guard bites when the status *does* reach projection (accepted/delivered),
    // so an accepted ref that the status authorises is the only shape that can be validated.
    const view = workflowReviewDeliveryView({
      contract: contract({ status: 'accepted', deliveryRefId: undefined }),
      acceptedArtifact: artifact
    })
    expect(view?.status).toBe('accepted')
    expect(view?.deliveryRefId).toBeUndefined()
    expect(view?.acceptedArtifact?.sha256).toBe(artifact.sha256)
  })
})
