import { realpathSync } from 'node:fs'
import { isAbsolute, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import type {
  ArtifactRef,
  CollaborationReference
} from '../../shared/agent-studio/collaboration-kernel-types'
import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host'
import type { WorkflowReviewNodeIdentity } from './workflow-review-execution-reader'
import { parseNativeWorkflowArtifactJsonEnvelope } from './native-workflow-artifact-json-output'

/** The host already captured the file and canonical ValueRef at completion. Never re-read
 * overwritten old-round bytes; acceptance separately verifies the current accepted file. */
export function assertWorkflowReviewArtifactJsonEvidence(input: {
  raw: string
  identity: WorkflowReviewNodeIdentity
  artifactRefs: readonly ArtifactRef[]
  resultScopeId: string
  getReference: (id: string) => CollaborationReference | null
}): void {
  try {
    const envelope = parseNativeWorkflowArtifactJsonEnvelope(input.raw)
    const authority = input.identity.authority
    if (
      !authority ||
      authority.executionHostId !== LOCAL_EXECUTION_HOST_ID ||
      isAbsolute(envelope.artifactPath)
    ) {
      throw new Error('untrusted source')
    }
    const root = realpathSync(authority.approvedRoot)
    const requested = resolve(root, envelope.artifactPath)
    const path = relative(root, requested)
    if (!path || path.startsWith('..') || isAbsolute(path)) {
      throw new Error('outside root')
    }
    let canonical = requested
    try {
      canonical = realpathSync(requested)
    } catch {
      /* A previous round's source may be gone. */
    }
    const inside = relative(root, canonical)
    if (!inside || inside.startsWith('..') || isAbsolute(inside)) {
      throw new Error('outside root')
    }
    const references = input.artifactRefs.filter(
      (reference) =>
        reference.kind === 'studio_file' &&
        reference.sha256 === envelope.sha256 &&
        reference.scope.kind === 'task' &&
        reference.scope.id === input.resultScopeId &&
        fileURLToPath(reference.uri) === canonical &&
        reference.byteLength !== undefined
    )
    if (
      references.length !== 1 ||
      !isDeepStrictEqual(input.getReference(references[0]!.refId), references[0])
    ) {
      throw new Error('captured source mismatch')
    }
  } catch {
    throw new Error('workflow_review_evidence_artifact_mismatch')
  }
}
