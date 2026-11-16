import { describe, expect, it, vi } from 'vitest'
import { WorkflowReviewContractSchema } from '../../shared/agent-studio/workflow-review-contract'
import { WorkflowRunRecordSchema } from '../../shared/agent-studio/workflow-types'
import { readWorkflowReviewDeliveryView } from './workflow-review-delivery-view-reader'

const timestamp = '2026-09-30T00:00:00.000Z'
const contract = WorkflowReviewContractSchema.parse({
  schemaVersion: 1,
  contractId: 'contract-1',
  workflowRunId: 'run-1',
  workflowId: 'workflow-1',
  participants: {
    coordinator: { actorId: 'studio:managed-agent:c', systemId: 'claude', sessionId: 's-c' },
    executor: { actorId: 'studio:managed-agent:e', systemId: 'codex', sessionId: 's-e' },
    reviewer: { actorId: 'studio:managed-agent:r', systemId: 'grok', sessionId: 's-r' }
  },
  status: 'delivered',
  draftRefId: 'draft-value',
  acceptedDraftRefId: 'draft-value',
  reviewRefId: 'review-1',
  deliveryRefId: 'workflow-delivery:contract-1',
  reworkRefIds: [],
  reworkCount: 0,
  maxRework: 2,
  createdAt: timestamp,
  updatedAt: timestamp
})
const valueRef = {
  schemaVersion: 1,
  refId: 'draft-value',
  kind: 'inline_json',
  scope: { kind: 'workflow', id: 'run-1' },
  value: { artifactPath: 'accepted.json' }
}
const artifact = {
  schemaVersion: 1,
  refId: 'accepted-file',
  kind: 'studio_file',
  scope: { kind: 'workflow', id: 'run-1' },
  uri: 'file:///tmp/accepted.json',
  mediaType: 'application/json',
  sha256: `sha256:${'a'.repeat(64)}`
}
const otherArtifact = { ...artifact, refId: 'other-file', uri: 'file:///tmp/other.json' }

function run(files: unknown[], workflowRunId = 'run-1', duplicateOwner = false) {
  const node = {
    nodeId: 'executor',
    kind: 'task',
    status: 'completed',
    attempts: 1,
    valueRefs: [valueRef],
    artifactRefs: files,
    updatedAt: timestamp
  }
  return WorkflowRunRecordSchema.parse({
    schemaVersion: 1,
    workflowRunId,
    correlationId: 'correlation-1',
    status: 'completed',
    definition: {
      schemaVersion: 1,
      workflowId: 'workflow-1',
      title: 'Review',
      nodes: [{ id: 'executor', kind: 'task', title: 'Executor' }]
    },
    nodes: duplicateOwner ? [node, { ...node, nodeId: 'other-owner' }] : [node],
    updatedAt: timestamp
  })
}

describe('accepted artifact binding refusals', () => {
  it('retains an unambiguous same-run file candidate', () => {
    const repository = { getReference: vi.fn().mockReturnValue(valueRef) }
    expect(
      readWorkflowReviewDeliveryView({ repository, run: run([artifact]) }, contract)
        ?.acceptedArtifact?.refId
    ).toBe('accepted-file')
  })

  it.each([
    [artifact, otherArtifact],
    [otherArtifact, artifact]
  ])('does not label the first of multiple files as the accepted artifact (%#)', (...files) => {
    const repository = { getReference: vi.fn().mockReturnValue(valueRef) }
    expect(
      readWorkflowReviewDeliveryView({ repository, run: run(files) }, contract)?.acceptedArtifact
    ).toBeUndefined()
  })

  it('refuses another run even if it carries the same value ref id', () => {
    const repository = { getReference: vi.fn().mockReturnValue(valueRef) }
    expect(
      readWorkflowReviewDeliveryView({ repository, run: run([artifact], 'run-2') }, contract)
        ?.acceptedArtifact
    ).toBeUndefined()
  })

  it('refuses ambiguous value ownership across nodes', () => {
    const repository = { getReference: vi.fn().mockReturnValue(valueRef) }
    expect(
      readWorkflowReviewDeliveryView({ repository, run: run([artifact], 'run-1', true) }, contract)
        ?.acceptedArtifact
    ).toBeUndefined()
  })

  it('refuses a repository result whose ref id differs from the requested accepted ref', () => {
    const repository = {
      getReference: vi.fn().mockReturnValue({ ...artifact, refId: 'wrong-ref' })
    }
    expect(
      readWorkflowReviewDeliveryView({ repository }, contract)?.acceptedArtifact
    ).toBeUndefined()
  })
})
