import { unwrapNativeWorkflowJsonReply } from './native-workflow-json-reply'
import { isDeepStrictEqual } from 'node:util'
import { assertWorkflowReviewArtifactJsonEvidence } from './workflow-review-artifact-json-evidence'
import { CollaborationReferenceSchema } from '../../shared/agent-studio/collaboration-kernel-types'
import type { WorkflowRunRecord } from '../../shared/agent-studio/workflow-types'
import type { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import type { WorkflowReviewExecutionReader } from './workflow-review-execution-reader'
import { readMaterializedProviderResult } from './workflow-data-plane-resolvers'
import {
  parseStructuredOutput,
  taskResultScopeId,
  workflowOutputOwnedByNode
} from './workflow-data-plane-utils'

/** Scope/content consistency only; this does not authenticate the producer's Room session or turn. */
export function assertWorkflowReviewEvidenceScope(input: {
  refId: string
  executorAgentId: string
  workflowRun: WorkflowRunRecord
  repository: Pick<
    CollaborationKernelRepository,
    'getReference' | 'getWorkflowResultMaterialization'
  >
  readNodeIdentity: WorkflowReviewExecutionReader['getNodeExecutionIdentity']
}): void {
  const stored = input.repository.getReference(input.refId)
  if (!stored) {
    throw new Error('workflow_review_evidence_not_found')
  }
  const parsed = CollaborationReferenceSchema.safeParse(stored)
  if (!parsed.success || parsed.data.refId !== input.refId) {
    throw new Error('workflow_review_evidence_identity_invalid')
  }
  const reference = parsed.data
  // A bare output pointer or provider-declared artifact hash does not prove materialized content.
  if (reference.kind !== 'inline_json') {
    throw new Error('workflow_review_evidence_producer_unverified')
  }
  const run = input.workflowRun
  if (
    (run.executionAuthority !== 'native_orchestration' && run.executionAuthority !== 'n8n') ||
    reference.scope.kind !== 'workflow' ||
    reference.scope.id !== run.workflowRunId
  ) {
    throw new Error('workflow_review_evidence_scope_mismatch')
  }
  const owners = run.nodes.filter((node) =>
    node.valueRefs?.some((value) => isDeepStrictEqual(value, reference))
  )
  if (owners.length !== 1) {
    throw new Error('workflow_review_evidence_node_mismatch')
  }
  const node = owners[0]!
  const definition = run.definition.nodes.find((entry) => entry.id === node.nodeId)
  if (
    node.kind !== 'task' ||
    node.status !== 'completed' ||
    node.attempts < 1 ||
    !node.taskId ||
    !node.runId ||
    definition?.kind !== 'task' ||
    definition.task?.targetAgentId !== input.executorAgentId ||
    !workflowOutputOwnedByNode(reference, node, run)
  ) {
    throw new Error('workflow_review_evidence_producer_unverified')
  }
  const identity = input.readNodeIdentity(run.workflowRunId, node.nodeId)
  const result = node.resultRefs?.[0]
  if (
    !identity ||
    identity.workflowRunId !== run.workflowRunId ||
    identity.nodeId !== node.nodeId ||
    identity.taskId !== node.taskId ||
    identity.nativeRunId !== node.runId ||
    identity.targetAgentId !== input.executorAgentId ||
    result?.kind !== 'provider_message' ||
    result.ownerAgentId !== identity.targetAgentId ||
    result.provider !== identity.provider ||
    result.sessionId !== identity.sessionId
  ) {
    throw new Error('workflow_review_evidence_native_identity_mismatch')
  }
  // Native drafts require an exact dispatch; legacy task-only scopes cannot prove the attempt.
  if (
    !node.dispatchId ||
    result.scope.kind !== 'task' ||
    result.scope.id !== taskResultScopeId(node)
  ) {
    throw new Error('workflow_review_evidence_attempt_mismatch')
  }
  const completion = identity.completion
  if (
    !completion ||
    completion.dispatchId !== node.dispatchId ||
    !isDeepStrictEqual(completion.resultRef, result) ||
    !completion.valueRefs.some((value) => isDeepStrictEqual(value, reference))
  ) {
    throw new Error('workflow_review_evidence_completion_mismatch')
  }
  const raw = readMaterializedProviderResult(result, input.repository)
  if (raw === null) {
    throw new Error('workflow_review_evidence_materialization_missing')
  }
  const output = definition.task?.output
  if (output?.mode !== 'structured') {
    throw new Error('workflow_review_evidence_content_mismatch')
  }
  if (output.source === 'artifact_json') {
    assertWorkflowReviewArtifactJsonEvidence({
      raw,
      identity,
      artifactRefs: node.artifactRefs ?? [],
      resultScopeId: result.scope.id,
      getReference: (id) => input.repository.getReference(id)
    })
    // Completion equality and workflowOutputOwnedByNode above authenticate the canonical value.
    // Its frozen schema still applies; the original final authenticates the captured file bytes.
    parseStructuredOutput(JSON.stringify(reference.value), output.schema)
  } else if (
    !isDeepStrictEqual(
      parseStructuredOutput(unwrapNativeWorkflowJsonReply(raw), output.schema),
      reference.value
    )
  ) {
    throw new Error('workflow_review_evidence_content_mismatch')
  }
}
