import { describe, expect, it } from 'vitest'
import { WorkflowReviewNativePromotionSchema } from './workflow-review-native-promotion'

const id = 'x'.repeat(10)
const artifact = {
  schemaVersion: 1,
  refId: 'provider-artifact:exec',
  kind: 'studio_file',
  scope: { kind: 'task', id: 'task-run-attempt:exec' },
  uri: 'file:///tmp/review-draft.json',
  mediaType: 'application/json',
  byteLength: 182,
  sha256: `sha256:${'a'.repeat(64)}`
}
const base = {
  intentId: id,
  workflowRunId: id,
  workflowBinding: {
    executionAuthority: 'native_orchestration',
    nativeRunId: id,
    correlationId: id,
    definitionVersion: 1,
    executionPlanHash: `sha256:${'b'.repeat(64)}`
  },
  participants: {
    coordinator: { actorId: 'studio:managed-agent:c', systemId: 'claude', sessionId: 's-c' },
    executor: { actorId: 'studio:managed-agent:e', systemId: 'codex', sessionId: 's-e' },
    reviewer: { actorId: 'studio:managed-agent:r', systemId: 'grok', sessionId: 's-r' }
  },
  draftRefId: id,
  reviewRefId: id,
  decision: 'accept' as const,
  transitionedAt: '2026-10-02T00:00:00.000Z'
}

describe('workflow review native promotion schema', () => {
  it('accepts an accepted artifact identity on an accept', () => {
    const parsed = WorkflowReviewNativePromotionSchema.safeParse({
      ...base,
      acceptedArtifact: artifact
    })
    expect(parsed.success).toBe(true)
  })

  it('accepts an accept with no accepted artifact (unprovable file)', () => {
    expect(WorkflowReviewNativePromotionSchema.safeParse(base).success).toBe(true)
  })

  it('rejects a malformed accepted artifact', () => {
    const parsed = WorkflowReviewNativePromotionSchema.safeParse({
      ...base,
      acceptedArtifact: { ...artifact, sha256: 'not-a-hash' }
    })
    expect(parsed.success).toBe(false)
  })
})
