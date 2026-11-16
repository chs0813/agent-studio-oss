import { createHash } from 'node:crypto'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { verifyReviewCanaryArtifactFromRun } from './native-workflow-review-canary-artifact'
import { REVIEW_CANARY_DRAFT_FILE } from './native-workflow-review-canary-support'

it('validates queue-backed artifacts without inventing legacy Task rows', () => {
  const directory = mkdtempSync(join(tmpdir(), 'review-n8n-artifact-'))
  const draft = { title: 'Reviewed draft', artifactPath: REVIEW_CANARY_DRAFT_FILE }
  const bytes = Buffer.from(JSON.stringify(draft))
  const path = join(directory, REVIEW_CANARY_DRAFT_FILE)
  writeFileSync(path, bytes)
  const hash = createHash('sha256').update(bytes).digest('hex')
  const ref = { refId: 'artifact-original', uri: path, sha256: `sha256:${hash}` }
  const getTask = vi.fn(() => {
    throw new Error('legacy_task_must_not_be_read')
  })
  const read = vi.fn(() => [ref])
  const input = {
    authority: { getNodeExecutionIdentity: () => ({ taskId: 'original-queue-item' }) },
    orchestrationDb: { getTask },
    executionArtifacts: { read },
    workflowArtifacts: {
      getArtifactMetadata: () => ({
        artifactId: ref.refId,
        uri: path,
        mediaType: 'application/json',
        sha256: hash,
        scope: { kind: 'workflow', id: 'review-run' }
      })
    },
    workflowRunId: 'review-run',
    workingDirectory: directory,
    expectedDraft: draft
  }
  expect(verifyReviewCanaryArtifactFromRun(input).durableRefId).toBe(ref.refId)
  expect(read).toHaveBeenCalledWith('review-run', 'executor')
  expect(getTask).not.toHaveBeenCalled()
  read.mockReturnValue([])
  expect(() => verifyReviewCanaryArtifactFromRun(input)).toThrow(
    'canary_review_artifact_ref_missing'
  )
  read.mockReturnValue([{ ...ref, sha256: `sha256:${'0'.repeat(64)}` }])
  expect(() => verifyReviewCanaryArtifactFromRun(input)).toThrow(
    'canary_review_artifact_hash_mismatch'
  )
})
