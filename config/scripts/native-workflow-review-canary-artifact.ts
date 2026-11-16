/**
 * The canary's artifact gate: the reviewed draft has to be a file on disk whose bytes, hash and
 * durable workflow artifact registration all agree. Kept beside - not inside - the canary support
 * module so both stay small enough to read.
 */
import { createHash } from 'node:crypto'
import { readFileSync, realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'
import { isPathInsideOrEqual } from '../../src/shared/cross-platform-path'

import {
  REVIEW_CANARY_DRAFT_FILE,
  reviewCanarySuccessPayload
} from './native-workflow-review-canary-support'
import type { WorkflowReviewContract } from '../../src/shared/agent-studio/workflow-review-contract'

const artifactRefSchema = z.object({
  refId: z.string().optional(),
  uri: z.string(),
  sha256: z.string().optional(),
  byteLength: z.number().int().nonnegative().optional()
})

type ReviewCanaryArtifactMetadata = Readonly<{
  artifactId: string
  uri: string
  mediaType: string
  byteLength?: number
  sha256: string
  scope: { kind: string; id: string }
}>

/**
 * Verifies the executor's on-disk draft against the durable record.
 *
 * Why this is a gate and not a report: A04 asks for a review bound to a concrete artifact version
 * whose bytes a UI can open. A ref that names a file nobody checked, or a hash that disagrees with
 * the bytes, would be exactly the kind of unverified claim the slice must not make.
 *
 * Why a missing reference fails instead of falling back to the path: the executor declares the file
 * through the product's artifact handoff contract, so main derives the reference from bytes it hashed.
 * A run without that reference means the declaration was dropped -- a defect to surface, not an
 * outcome to report as 'no durable artifact'.
 */
export function verifyReviewCanaryArtifact(input: {
  taskResult?: string | null
  artifactRefs?: unknown
  workingDirectory: string
  fileName: string
  expectedDraft: unknown
}) {
  const refs =
    input.artifactRefs !== undefined
      ? z.array(artifactRefSchema).parse(input.artifactRefs)
      : input.taskResult
        ? z
            .object({ artifactRefs: z.array(artifactRefSchema).default([]) })
            .parse(JSON.parse(input.taskResult)).artifactRefs
        : []
  const matches = (uri: string) => uri === input.fileName || uri.endsWith(`/${input.fileName}`)
  const ref = refs.find((entry) => matches(entry.uri))
  if (!ref?.refId) {
    throw new Error('canary_review_artifact_ref_missing')
  }
  if (!ref.sha256) {
    throw new Error('canary_review_artifact_ref_unsigned')
  }
  const rawPath = ref.uri.startsWith('file://') ? fileURLToPath(ref.uri) : ref.uri
  // The artifact must be the run's own file, not a path elsewhere on the machine. Both sides are
  // canonicalised because a workspace path and a ref produced by realpath can differ by symlink
  // (macOS /var -> /private/var), and a textual compare would then reject a legitimate artifact.
  const filePath = realpathSync(rawPath)
  if (!isPathInsideOrEqual(realpathSync(input.workingDirectory), filePath)) {
    throw new Error('canary_review_artifact_outside_workspace')
  }
  const bytes = readFileSync(filePath)
  const actualSha256 = `sha256:${createHash('sha256').update(bytes).digest('hex')}`
  if (ref.sha256 !== actualSha256) {
    throw new Error('canary_review_artifact_hash_mismatch')
  }
  if (ref.byteLength !== undefined && ref.byteLength !== bytes.byteLength) {
    throw new Error('canary_review_artifact_length_mismatch')
  }
  // The reviewed version must be the bytes on disk, not merely a matching reference.
  if (JSON.stringify(JSON.parse(bytes.toString('utf8'))) !== JSON.stringify(input.expectedDraft)) {
    throw new Error('canary_review_artifact_content_mismatch')
  }
  return {
    uri: ref.uri,
    durableRefId: ref.refId,
    declaredSha256: ref.sha256,
    actualSha256,
    actualHexSha256: actualSha256.slice('sha256:'.length),
    byteLength: bytes.byteLength
  }
}

/** Locates the executor's durable Task result, then verifies the artifact it claims. */
export function verifyReviewCanaryArtifactFromRun(input: {
  authority: {
    getNodeExecutionIdentity: (
      workflowRunId: string,
      nodeId: string
    ) => { taskId: string } | null | undefined
  }
  orchestrationDb: { getTask: (id: string) => { result: string | null } | null | undefined }
  executionArtifacts?: { read: (runId: string, nodeId: string) => unknown }
  workflowArtifacts: {
    getArtifactMetadata: (artifactId: string) => ReviewCanaryArtifactMetadata | null
  }
  workflowRunId: string
  workingDirectory: string
  expectedDraft: unknown
}) {
  const identity = input.authority.getNodeExecutionIdentity(input.workflowRunId, 'executor')
  const artifact = verifyReviewCanaryArtifact({
    ...(input.executionArtifacts
      ? { artifactRefs: input.executionArtifacts.read(input.workflowRunId, 'executor') }
      : {
          taskResult: identity
            ? (input.orchestrationDb.getTask(identity.taskId)?.result ?? null)
            : null
        }),
    workingDirectory: input.workingDirectory,
    fileName: REVIEW_CANARY_DRAFT_FILE,
    expectedDraft: input.expectedDraft
  })
  // A Task result is not a surface a user can browse: the reference has to have reached the durable
  // workflow artifact registry with matching bytes and workflow scope, or the deliverable is not
  // actually openable and must not be reported as if it were.
  const metadata = input.workflowArtifacts.getArtifactMetadata(artifact.durableRefId)
  if (!metadata) {
    throw new Error('canary_review_artifact_unregistered')
  }
  if (metadata.scope.kind !== 'workflow' || metadata.scope.id !== input.workflowRunId) {
    throw new Error('canary_review_artifact_registry_scope_mismatch')
  }
  if (metadata.sha256 !== artifact.actualHexSha256) {
    throw new Error('canary_review_artifact_registry_hash_mismatch')
  }
  return {
    ...artifact,
    mediaType: metadata.mediaType,
    registeredWorkflowRunId: metadata.scope.id
  }
}

/** Report success only after verifying the accepted artifact's bytes and durable registry entry. */
export function readVerifiedReviewCanarySuccess(
  input: Parameters<typeof verifyReviewCanaryArtifactFromRun>[0] & {
    contract: WorkflowReviewContract
    summary: {
      contractStatus: string
      reviewToolCalls: number
      nativeRunStatus: string | null
      reworkRounds: number
      round0DraftRefId: string | null
      round1DraftRefId: string | null
    }
  }
) {
  const artifact = verifyReviewCanaryArtifactFromRun(input)
  const { contract } = input
  return reviewCanarySuccessPayload({
    ...input.summary,
    coordinatorProvider: 'codex',
    executorProvider: contract.participants.executor.systemId,
    reviewerProvider: contract.participants.reviewer.systemId,
    sessionIds: [
      contract.participants.coordinator.sessionId,
      contract.participants.executor.sessionId,
      contract.participants.reviewer.sessionId
    ],
    deliveryRefId: contract.deliveryRefId ?? null,
    artifactSha256: artifact.actualSha256,
    artifactBytes: artifact.byteLength,
    artifactDurableRefId: artifact.durableRefId,
    artifactMediaType: artifact.mediaType
  })
}
