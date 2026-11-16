import { mkdtempSync, writeFileSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { readWorkflowReviewAcceptedArtifact } from './workflow-review-accepted-artifact-read'

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'a04-read-'))
  dirs.push(dir)
  return dir
}

function sha256(text: string): string {
  return `sha256:${createHash('sha256').update(text).digest('hex')}`
}

function artifactFor(path: string, text: string) {
  return {
    schemaVersion: 1 as const,
    refId: 'provider-artifact:exec',
    kind: 'studio_file' as const,
    scope: { kind: 'task' as const, id: 'task-run-attempt:exec' },
    uri: pathToFileURL(path).href,
    mediaType: 'application/json',
    byteLength: Buffer.byteLength(text),
    sha256: sha256(text)
  }
}

/**
 * The pinned authority for a fixture. The approved root defaults to the artifact's own directory,
 * which is the operator-facing shape: a file accepted under the root it was produced in.
 */
function authorityFor(path: string, overrides: Record<string, unknown> = {}) {
  return {
    executionHostId: 'local',
    approvedRoot: dirname(path),
    ...overrides
  }
}

function contract(overrides: Record<string, unknown> = {}) {
  return {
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
    deliveryRefId: 'workflow-delivery:contract-1',
    reworkRefIds: [],
    reworkCount: 0,
    maxRework: 2,
    createdAt: '2026-09-30T00:00:00.000Z',
    updatedAt: '2026-09-30T00:00:01.000Z',
    ...overrides
  }
}

function deps(row: unknown) {
  const repository = {
    getWorkflowReviewContract: vi.fn().mockReturnValue(row),
    getReference: vi.fn()
  }
  return { repository, readRun: () => null }
}

describe('readWorkflowReviewAcceptedArtifact', () => {
  it('reads the accepted file content when its bytes match the accepted hash', () => {
    const dir = tempDir()
    const path = join(dir, 'review-draft.json')
    const text = '{"title":"t","body":"b"}'
    writeFileSync(path, text)
    const row = contract({
      acceptedArtifact: artifactFor(path, text),
      acceptedArtifactAuthority: authorityFor(path)
    })
    const result = readWorkflowReviewAcceptedArtifact(deps(row), 'contract-1')
    expect(result).toMatchObject({ ok: true, content: text, sha256: sha256(text) })
  })

  it('refuses when the file bytes drifted from the accepted hash', () => {
    const dir = tempDir()
    const path = join(dir, 'review-draft.json')
    writeFileSync(path, 'changed')
    const row = contract({
      acceptedArtifact: artifactFor(path, 'original'),
      acceptedArtifactAuthority: authorityFor(path)
    })
    expect(readWorkflowReviewAcceptedArtifact(deps(row), 'contract-1')).toEqual({
      ok: false,
      reason: 'artifact_drifted'
    })
  })

  it('refuses when the accepted file is missing', () => {
    const dir = tempDir()
    const path = join(dir, 'gone.json')
    const row = contract({
      acceptedArtifact: artifactFor(path, 'x'),
      acceptedArtifactAuthority: authorityFor(path)
    })
    expect(readWorkflowReviewAcceptedArtifact(deps(row), 'contract-1')).toEqual({
      ok: false,
      reason: 'artifact_missing'
    })
  })

  it('refuses a symlinked path whose resolved content does not match the accepted hash', () => {
    const dir = tempDir()
    const real = join(dir, 'real.json')
    writeFileSync(real, 'actual-content')
    const link = join(dir, 'link.json')
    symlinkSync(real, link)
    // The recorded identity claims different bytes; canonical resolution reaches the real file and
    // its hash disagrees, so the read is refused rather than showing a file that was never accepted.
    const row = contract({
      acceptedArtifact: artifactFor(link, 'claimed-content'),
      acceptedArtifactAuthority: authorityFor(link)
    })
    expect(readWorkflowReviewAcceptedArtifact(deps(row), 'contract-1')).toEqual({
      ok: false,
      reason: 'artifact_drifted'
    })
  })

  it('reads through a normal system symlinked ancestor like the temp dir', () => {
    const dir = tempDir()
    const path = join(dir, 'review-draft.json')
    const text = '{"ok":true}'
    writeFileSync(path, text)
    // tmpdir() is itself a symlinked ancestor on macOS; canonical resolution must not reject it.
    const row = contract({
      acceptedArtifact: artifactFor(path, text),
      acceptedArtifactAuthority: authorityFor(path)
    })
    expect(readWorkflowReviewAcceptedArtifact(deps(row), 'contract-1')).toMatchObject({
      ok: true,
      content: text
    })
  })

  it('refuses when the contract is unknown or carries no accepted artifact', () => {
    expect(readWorkflowReviewAcceptedArtifact(deps(null), 'missing')).toEqual({
      ok: false,
      reason: 'not_delivered'
    })
    const noArtifact = contract({ acceptedArtifact: undefined })
    expect(readWorkflowReviewAcceptedArtifact(deps(noArtifact), 'contract-1')).toEqual({
      ok: false,
      reason: 'no_accepted_artifact'
    })
  })

  it('refuses a non-studio_file accepted reference', () => {
    const row = contract({
      acceptedArtifact: { ...artifactFor('/tmp/x', 'x'), kind: 'provider_artifact' },
      acceptedArtifactAuthority: { executionHostId: 'local', approvedRoot: '/tmp' }
    })
    // provider_artifact has no sha256 passthrough here; unsupported
    expect(readWorkflowReviewAcceptedArtifact(deps(row), 'contract-1').ok).toBe(false)
  })
  it('refuses a pinned accepted ref whose file cannot be resolved under its approved root (unknown owner)', () => {
    // A pinned accepted identity whose uri is outside (indeed absent from) its pinned root: there is
    // no file to prove under that root, so the read is refused by containment rather than reading a
    // same-named file elsewhere on disk.
    const missingRoot = join(tmpdir(), 'a04-read-absent-root')
    const row = contract({
      acceptedArtifact: {
        schemaVersion: 1,
        refId: 'provider-artifact:ghost',
        kind: 'studio_file',
        scope: { kind: 'task', id: 'task-run-attempt:gone' },
        uri: 'file:///definitely/not/here/review-draft.json',
        mediaType: 'application/json',
        byteLength: 10,
        sha256: `sha256:${'7'.repeat(64)}`
      },
      acceptedArtifactAuthority: { executionHostId: 'local', approvedRoot: missingRoot }
    })
    expect(readWorkflowReviewAcceptedArtifact(deps(row), 'contract-1')).toEqual({
      ok: false,
      reason: 'artifact_outside_approved_root'
    })
  })

  it('refuses an accepted file that lives outside the pinned approved root', () => {
    // The bytes are correct and self-consistent, but the file is not under the approved root, so it
    // is not the version that was accepted *there* — a same-bytes file elsewhere must be refused.
    const root = tempDir()
    const outside = tempDir()
    const path = join(outside, 'review-draft.json')
    const text = '{"title":"t","body":"b"}'
    writeFileSync(path, text)
    const row = contract({
      acceptedArtifact: artifactFor(path, text),
      acceptedArtifactAuthority: { executionHostId: 'local', approvedRoot: root }
    })
    expect(readWorkflowReviewAcceptedArtifact(deps(row), 'contract-1')).toEqual({
      ok: false,
      reason: 'artifact_outside_approved_root'
    })
  })

  it('refuses a symlink inside the approved root that escapes to a file outside it', () => {
    // The recorded uri is under the approved root, but it is a symlink resolving outside the root:
    // canonical containment must refuse the escape even though the link path looks contained.
    const root = tempDir()
    const outside = tempDir()
    const target = join(outside, 'secret.json')
    const text = '{"title":"t","body":"b"}'
    writeFileSync(target, text)
    const link = join(root, 'review-draft.json')
    symlinkSync(target, link)
    const row = contract({
      acceptedArtifact: artifactFor(link, text),
      acceptedArtifactAuthority: { executionHostId: 'local', approvedRoot: root }
    })
    expect(readWorkflowReviewAcceptedArtifact(deps(row), 'contract-1')).toEqual({
      ok: false,
      reason: 'artifact_outside_approved_root'
    })
  })

  it('refuses when the pinned execution host is not a trusted local host', () => {
    const dir = tempDir()
    const path = join(dir, 'review-draft.json')
    const text = '{"title":"t","body":"b"}'
    writeFileSync(path, text)
    const row = contract({
      acceptedArtifact: artifactFor(path, text),
      acceptedArtifactAuthority: { executionHostId: 'ssh:builder-01', approvedRoot: dir }
    })
    expect(readWorkflowReviewAcceptedArtifact(deps(row), 'contract-1')).toEqual({
      ok: false,
      reason: 'artifact_host_untrusted'
    })
  })

  it('refuses a contract that pins an artifact but no authority (un-pinned historical row)', () => {
    const dir = tempDir()
    const path = join(dir, 'review-draft.json')
    const text = '{"title":"t","body":"b"}'
    writeFileSync(path, text)
    const row = contract({ acceptedArtifact: artifactFor(path, text) })
    expect(readWorkflowReviewAcceptedArtifact(deps(row), 'contract-1')).toEqual({
      ok: false,
      reason: 'no_accepted_artifact'
    })
  })
})
