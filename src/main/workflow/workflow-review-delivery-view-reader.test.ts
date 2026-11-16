import type { WorkflowReviewContract } from '../../shared/agent-studio/workflow-review-contract'
import { reviewReadRun } from './workflow-review-read-fixtures'
import { describe, expect, it, vi } from 'vitest'
import { readWorkflowReviewDeliveryView } from './workflow-review-delivery-view-reader'

function contract(overrides: Partial<WorkflowReviewContract> = {}): WorkflowReviewContract {
  return {
    schemaVersion: 1 as const,
    contractId: 'contract-1',
    workflowRunId: 'run-1',
    workflowId: 'workflow-1',
    participants: {
      coordinator: { actorId: 'studio:managed-agent:c', systemId: 'claude', sessionId: 's-c' },
      executor: { actorId: 'studio:managed-agent:e', systemId: 'codex', sessionId: 's-e' },
      reviewer: { actorId: 'studio:managed-agent:r', systemId: 'grok', sessionId: 's-r' }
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
  schemaVersion: 1 as const,
  refId: 'draft-1',
  kind: 'studio_file' as const,
  scope: { kind: 'workflow' as const, id: 'run-1' },
  uri: 'file:///tmp/accepted.html',
  mediaType: 'text/html',
  byteLength: 182,
  sha256: `sha256:${'c'.repeat(64)}`
}

describe('workflow review delivery view reader', () => {
  it('resolves the accepted draft ref to its artifact hash', () => {
    const repository = { getReference: vi.fn().mockReturnValue(artifact) }
    const view = readWorkflowReviewDeliveryView({ repository }, contract())
    expect(repository.getReference).toHaveBeenCalledWith('draft-1')
    expect(view?.acceptedArtifact?.sha256).toBe(artifact.sha256)
  })

  it('exposes the accepted version but no artifact when the ref is unresolved', () => {
    const repository = { getReference: vi.fn().mockReturnValue(null) }
    const view = readWorkflowReviewDeliveryView({ repository }, contract())
    expect(view?.acceptedDraftRefId).toBe('draft-1')
    expect(view?.acceptedArtifact).toBeUndefined()
  })

  it('does not present a non-file reference as an openable artifact', () => {
    const repository = {
      getReference: vi.fn().mockReturnValue({
        schemaVersion: 1 as const,
        refId: 'draft-1',
        kind: 'inline_json' as const,
        scope: { kind: 'workflow' as const, id: 'run-1' },
        value: { ok: true }
      })
    }
    const view = readWorkflowReviewDeliveryView({ repository }, contract())
    expect(view?.acceptedArtifact).toBeUndefined()
    expect(view?.status).toBe('delivered')
  })

  it('resolves the reviewed file when the accepted ref is the node value ref', () => {
    const valueRef = {
      schemaVersion: 1 as const,
      refId: 'draft-value',
      kind: 'inline_json' as const,
      scope: { kind: 'workflow' as const, id: 'run-1' },
      value: { artifactPath: 'review-draft.json' }
    }
    const fileRef = {
      schemaVersion: 1 as const,
      refId: 'provider-artifact:exec',
      kind: 'studio_file' as const,
      scope: { kind: 'task' as const, id: 'task-run-attempt:exec' },
      uri: 'file:///tmp/review-draft.json',
      mediaType: 'application/json',
      byteLength: 182,
      sha256: `sha256:${'d'.repeat(64)}`
    }
    const repository = { getReference: vi.fn().mockReturnValue(valueRef) }
    const run = reviewReadRun([
      { nodeId: 'executor', valueRefs: [valueRef], artifactRefs: [fileRef] },
      {
        nodeId: 'reviewer',
        valueRefs: [
          {
            schemaVersion: 1 as const,
            kind: 'inline_json' as const,
            refId: 'review-value',
            scope: { kind: 'workflow' as const, id: 'run-1' },
            value: null
          }
        ]
      }
    ])
    const view = readWorkflowReviewDeliveryView(
      { repository, run: run },
      contract({ acceptedDraftRefId: 'draft-value', draftRefId: 'draft-value' })
    )
    expect(view?.acceptedArtifact?.sha256).toBe(fileRef.sha256)
    expect(view?.acceptedArtifact?.refId).toBe('provider-artifact:exec')
  })

  it('does not expose a file the node recorded for a different value ref', () => {
    const valueRef = {
      schemaVersion: 1 as const,
      refId: 'draft-value',
      kind: 'inline_json' as const,
      scope: { kind: 'workflow' as const, id: 'run-1' },
      value: { artifactPath: 'review-draft.json' }
    }
    const fileRef = {
      schemaVersion: 1 as const,
      refId: 'provider-artifact:other',
      kind: 'studio_file' as const,
      scope: { kind: 'task' as const, id: 'task-run-attempt:other' },
      uri: 'file:///tmp/other.json',
      mediaType: 'application/json',
      sha256: `sha256:${'e'.repeat(64)}`
    }
    const repository = { getReference: vi.fn().mockReturnValue(valueRef) }
    const run = reviewReadRun([
      {
        nodeId: 'executor',
        valueRefs: [
          {
            schemaVersion: 1,
            kind: 'inline_json',
            refId: 'unrelated',
            scope: { kind: 'workflow', id: 'run-1' },
            value: null
          }
        ],
        artifactRefs: [fileRef]
      }
    ])
    const view = readWorkflowReviewDeliveryView(
      { repository, run: run },
      contract({ acceptedDraftRefId: 'draft-value', draftRefId: 'draft-value' })
    )
    expect(view?.acceptedArtifact).toBeUndefined()
  })

  it('still exposes no artifact when the node is absent and the ref is not a file', () => {
    const repository = {
      getReference: vi.fn().mockReturnValue({
        schemaVersion: 1 as const,
        refId: 'draft-1',
        kind: 'inline_json' as const,
        scope: { kind: 'workflow' as const, id: 'run-1' },
        value: { ok: true }
      })
    }
    const view = readWorkflowReviewDeliveryView({ repository }, contract())
    expect(view?.acceptedArtifact).toBeUndefined()
  })

  it('projects nothing for a contract that has not been accepted', () => {
    const repository = { getReference: vi.fn().mockReturnValue(artifact) }
    const view = readWorkflowReviewDeliveryView({ repository }, contract({ status: 'in_review' }))
    expect(view).toBeNull()
  })
  it('prefers the pinned accepted artifact over a drifted node ref', () => {
    const pinned = {
      schemaVersion: 1 as const,
      refId: 'provider-artifact:pinned',
      kind: 'studio_file' as const,
      scope: { kind: 'task' as const, id: 'task-run-attempt:exec' },
      uri: 'file:///tmp/pinned.json',
      mediaType: 'application/json',
      byteLength: 10,
      sha256: `sha256:${'1'.repeat(64)}`
    }
    const drifted = {
      ...pinned,
      refId: 'provider-artifact:drifted',
      uri: 'file:///tmp/drifted.json',
      sha256: `sha256:${'2'.repeat(64)}`
    }
    const valueRef = {
      schemaVersion: 1 as const,
      refId: 'draft-value',
      kind: 'inline_json' as const,
      scope: { kind: 'workflow' as const, id: 'run-1' },
      value: { artifactPath: 'review-draft.json' }
    }
    const repository = { getReference: vi.fn().mockReturnValue(valueRef) }
    const run = reviewReadRun([
      { nodeId: 'executor', valueRefs: [valueRef], artifactRefs: [drifted] }
    ])
    const view = readWorkflowReviewDeliveryView(
      { repository, run: run },
      contract({ acceptedArtifact: pinned })
    )
    expect(view?.acceptedArtifact?.refId).toBe('provider-artifact:pinned')
    expect(view?.acceptedArtifact?.sha256).toBe(pinned.sha256)
  })

  it('falls back to node resolution only when no pinned artifact exists', () => {
    const valueRef = {
      schemaVersion: 1 as const,
      refId: 'draft-value',
      kind: 'inline_json' as const,
      scope: { kind: 'workflow' as const, id: 'run-1' },
      value: { artifactPath: 'review-draft.json' }
    }
    const fileRef = {
      schemaVersion: 1 as const,
      refId: 'provider-artifact:exec',
      kind: 'studio_file' as const,
      scope: { kind: 'task' as const, id: 'task-run-attempt:exec' },
      uri: 'file:///tmp/review-draft.json',
      mediaType: 'application/json',
      sha256: `sha256:${'3'.repeat(64)}`
    }
    const repository = { getReference: vi.fn().mockReturnValue(valueRef) }
    const run = reviewReadRun([
      { nodeId: 'executor', valueRefs: [valueRef], artifactRefs: [fileRef] }
    ])
    const view = readWorkflowReviewDeliveryView(
      { repository, run: run },
      contract({ acceptedDraftRefId: 'draft-value', draftRefId: 'draft-value' })
    )
    expect(view?.acceptedArtifact?.refId).toBe('provider-artifact:exec')
  })
})
