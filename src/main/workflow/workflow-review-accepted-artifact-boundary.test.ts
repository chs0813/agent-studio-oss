import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { WorkflowReviewContractSchema } from '../../shared/agent-studio/workflow-review-contract'
import { WorkflowRunRecordSchema } from '../../shared/agent-studio/workflow-types'
import { CollaborationReferenceSchema } from '../../shared/agent-studio/collaboration-kernel-types'
import { readWorkflowReviewAcceptedArtifact } from './workflow-review-accepted-artifact-read'

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})
const time = '2026-09-30T00:00:00.000Z'
const value = CollaborationReferenceSchema.parse({
  schemaVersion: 1,
  refId: 'draft-1',
  kind: 'inline_json',
  scope: { kind: 'workflow', id: 'run-1' },
  value: { artifactPath: 'accepted.json' }
})

function fixture(bytes: Buffer, mediaType = 'application/json', pinned = true) {
  const dir = mkdtempSync(join(tmpdir(), 'a04-boundary-'))
  dirs.push(dir)
  const path = join(dir, 'accepted.json')
  writeFileSync(path, bytes)
  const artifact = {
    schemaVersion: 1,
    refId: 'file-1',
    kind: 'studio_file',
    scope: { kind: 'workflow', id: 'run-1' },
    uri: pathToFileURL(path).href,
    mediaType,
    sha256: `sha256:${createHash('sha256').update(bytes).digest('hex')}`
  }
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
    draftRefId: 'draft-1',
    acceptedDraftRefId: 'draft-1',
    reviewRefId: 'review-1',
    deliveryRefId: 'delivery-1',
    ...(pinned
      ? {
          acceptedArtifact: artifact,
          acceptedArtifactAuthority: { executionHostId: 'local', approvedRoot: dir }
        }
      : {}),
    reworkRefIds: [],
    reworkCount: 0,
    maxRework: 2,
    createdAt: time,
    updatedAt: time
  })
  const run = WorkflowRunRecordSchema.parse({
    schemaVersion: 1,
    workflowRunId: 'run-1',
    correlationId: 'correlation-1',
    status: 'completed',
    definition: {
      schemaVersion: 1,
      workflowId: 'workflow-1',
      title: 'Review',
      nodes: [{ id: 'executor', kind: 'task', title: 'Executor' }]
    },
    nodes: [
      {
        nodeId: 'executor',
        kind: 'task',
        status: 'completed',
        attempts: 1,
        valueRefs: [value],
        artifactRefs: [artifact],
        updatedAt: time
      }
    ],
    updatedAt: time
  })
  return {
    repository: {
      getWorkflowReviewContract: vi.fn(() => contract),
      getReference: vi.fn(() => value)
    },
    readRun: () => run
  }
}

describe('accepted artifact content boundaries', () => {
  it('does not certify current node replacement bytes for an unpinned historical contract', () => {
    const deps = fixture(Buffer.from('{"replacement":true}'), 'application/json', false)
    expect(readWorkflowReviewAcceptedArtifact(deps, 'contract-1')).toMatchObject({ ok: false })
  })
  it('does not render accepted binary artifacts as lossy text', () => {
    const deps = fixture(Buffer.from([0x89, 0x50, 0x4e, 0x47]), 'image/png')
    expect(readWorkflowReviewAcceptedArtifact(deps, 'contract-1')).toMatchObject({ ok: false })
  })
  it('refuses invalid UTF-8 instead of replacing accepted bytes with a different displayed string', () => {
    const deps = fixture(Buffer.from([0xc3, 0x28]), 'text/plain')
    expect(readWorkflowReviewAcceptedArtifact(deps, 'contract-1')).toMatchObject({ ok: false })
  })
})
