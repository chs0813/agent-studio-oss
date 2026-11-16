import { mkdtempSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { nativeLocalFileArtifactRef } from '../native-session/native-local-file-artifacts'
import { taskScopedArtifactRefs } from '../task-bus/task-bus-native-event-refs'
import { assertWorkflowReviewArtifactJsonEvidence } from './workflow-review-artifact-json-evidence'

const directories: string[] = []
afterEach(() =>
  directories.splice(0).forEach((path) => rmSync(path, { recursive: true, force: true }))
)
function fixture() {
  const cwd = mkdtempSync(join(tmpdir(), 'studio-review-artifact-proof-'))
  directories.push(cwd)
  writeFileSync(join(cwd, 'draft.json'), '{"body":"exact"}')
  const file = nativeLocalFileArtifactRef({
    binding: { agent: 'codex', sessionId: 'session', cwd },
    rawPath: 'draft.json',
    sourceId: 'original-result'
  })
  if (!file) {
    throw new Error('fixture file missing')
  }
  const artifactRefs = taskScopedArtifactRefs(
    { taskId: 'task', runId: 'native', dispatchId: 'dispatch' },
    [file]
  )
  const reference = artifactRefs[0]!
  return {
    cwd,
    reference,
    input: {
      raw: JSON.stringify({ schemaVersion: 1, artifactPath: 'draft.json', sha256: file.sha256 }),
      identity: {
        workflowRunId: 'run',
        nativeRunId: 'native',
        nodeId: 'node',
        taskId: 'task',
        targetAgentId: 'agent',
        provider: 'codex',
        sessionId: 'session',
        authority: { executionHostId: 'local', approvedRoot: cwd },
        completion: null
      },
      artifactRefs,
      resultScopeId: reference.scope.id,
      getReference: () => reference
    }
  }
}

it('verifies a single annotated artifact pointer against captured original completion evidence', () => {
  const f = fixture()
  f.input.raw = `File is valid. Final response:\n\n\`\`\`json\n${f.input.raw}\n\`\`\``
  expect(() => assertWorkflowReviewArtifactJsonEvidence(f.input)).not.toThrow()
})

it('replays a captured source after the earlier round file disappears', () => {
  const f = fixture()
  unlinkSync(join(f.cwd, 'draft.json'))
  expect(() => assertWorkflowReviewArtifactJsonEvidence(f.input)).not.toThrow()
})

it.each(['ssh-host', 'unregistered-host'])(
  'rejects an untrusted frozen execution host %s',
  (executionHostId) => {
    const f = fixture()
    f.input.identity.authority.executionHostId = executionHostId
    expect(() => assertWorkflowReviewArtifactJsonEvidence(f.input)).toThrow(
      'workflow_review_evidence_artifact_mismatch'
    )
  }
)

it('rejects missing authority, root, stored reference and ambiguous or incorrectly scoped artifacts', () => {
  const f = fixture()
  const attempts = [
    { ...f.input, identity: { ...f.input.identity, authority: null } },
    {
      ...f.input,
      identity: {
        ...f.input.identity,
        authority: { executionHostId: 'local', approvedRoot: join(f.cwd, 'absent') }
      }
    },
    { ...f.input, getReference: () => null },
    { ...f.input, artifactRefs: [] },
    { ...f.input, artifactRefs: [f.reference, f.reference] },
    { ...f.input, resultScopeId: 'wrong-attempt' }
  ]
  attempts.forEach((input) =>
    expect(() => assertWorkflowReviewArtifactJsonEvidence(input)).toThrow(
      'workflow_review_evidence_artifact_mismatch'
    )
  )
})

it.each(['/absolute.json', '../outside.json', '.', 'nested/../../outside.json'])(
  'rejects pointer root escape %s',
  (artifactPath) => {
    const f = fixture()
    f.input.raw = JSON.stringify({ schemaVersion: 1, artifactPath, sha256: f.reference.sha256 })
    expect(() => assertWorkflowReviewArtifactJsonEvidence(f.input)).toThrow(
      'workflow_review_evidence_artifact_mismatch'
    )
  }
)

it('rejects a path that now resolves through a symlink outside the frozen root', () => {
  const f = fixture()
  const outside = fixture()
  unlinkSync(join(f.cwd, 'draft.json'))
  symlinkSync(join(outside.cwd, 'draft.json'), join(f.cwd, 'draft.json'))
  expect(() => assertWorkflowReviewArtifactJsonEvidence(f.input)).toThrow(
    'workflow_review_evidence_artifact_mismatch'
  )
})
