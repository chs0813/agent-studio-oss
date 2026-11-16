import type { ManagedAgentWorkspaceSource } from '../native-session/managed-agent-workspace-host'
import type { NativeChatMessage } from '../../shared/native-chat-types'
import {
  ArtifactRefSchema,
  ResultRefSchema,
  ValueRefSchema,
  type ResultRef,
  type WorkflowArtifactMetadata
} from '../../shared/agent-studio/collaboration-kernel-types'
import type { JsonValue } from '../../shared/agent-studio/workflow-v2-types'
import type { WorkflowNodeRun, WorkflowRunRecord } from '../../shared/agent-studio/workflow-types'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import { nativeLocalFileArtifactMatches } from '../native-session/native-local-file-artifacts'
import { nativeSessionBindingForManagedAgent } from '../task-bus/task-bus-native-session'
import { isTaskBusDispatchControlValueRef } from '../task-bus/task-bus-dispatch-preparation'
import type { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import {
  artifactMetadataValue,
  artifactValue,
  matchesTaskResultScopeId,
  taskResultScopeId,
  textFromMessage,
  workflowOutputOwnedByNode
} from './workflow-data-plane-utils'

export type WorkflowDataPlaneRepository = Pick<
  CollaborationKernelRepository,
  | 'getReference'
  | 'putReference'
  | 'getWorkflowResultMaterialization'
  | 'putWorkflowResultMaterialization'
  | 'getArtifactMetadata'
  | 'putArtifactMetadata'
  | 'getWorkflowReviewRoundInput'
>

export type WorkflowProviderResultResolverDeps = Readonly<{
  repository: WorkflowDataPlaneRepository
  agents: Partial<ManagedAgentWorkspaceSource> & {
    getManagedAgentInstances(): ManagedAgentInstance[]
  }
  readProviderMessages?: (binding: NativeSessionBinding) => Promise<readonly NativeChatMessage[]>
  now(): string
}>

export async function resolveProviderResult(
  input: ResultRef,
  expectedNode: WorkflowNodeRun | undefined,
  deps: WorkflowProviderResultResolverDeps
): Promise<JsonValue> {
  const reference = verifiedProviderResultReference(input, expectedNode, deps.repository)
  const materialized = readProviderResultMaterialization(reference, deps.repository)
  if (materialized !== undefined) {
    return materialized
  }
  const candidates = deps.agents
    .getManagedAgentInstances()
    .filter(
      (agent) =>
        agent.system === reference.provider &&
        agent.providerSession?.id === reference.sessionId &&
        (!reference.ownerAgentId || agent.id === reference.ownerAgentId)
    )
  if (candidates.length !== 1) {
    throw new Error('workflow_result_ref_owner_ambiguous')
  }
  const binding = nativeSessionBindingForManagedAgent(candidates[0]!, deps.agents)
  if (
    !binding ||
    binding.agent !== reference.provider ||
    binding.sessionId !== reference.sessionId
  ) {
    throw new Error('workflow_result_ref_owner_mismatch')
  }
  if (!deps.readProviderMessages) {
    throw new Error('workflow_provider_result_reader_unavailable')
  }
  const messages = await deps.readProviderMessages(binding)
  const message = messages.find((entry) => entry.id === reference.messageId)
  if (!message) {
    throw new Error('workflow_result_ref_message_not_found')
  }
  const text = textFromMessage(message)
  if (!text) {
    throw new Error('workflow_result_ref_message_empty')
  }
  return deps.repository.putWorkflowResultMaterialization({
    resultRef: reference,
    value: text,
    updatedAt: deps.now()
  }).value
}

/** Read only the bounded value already committed by Task Bus. This never
 * opens or resumes a provider session, so it is safe for evidence preview. */
export function readMaterializedProviderResult(
  input: unknown,
  repository: Pick<WorkflowDataPlaneRepository, 'getReference' | 'getWorkflowResultMaterialization'>
): string | null {
  const reference = parseProviderResultReference(input, undefined)
  const stored = repository.getReference(reference.refId)
  // Legacy Task Bus rows predate the Collaboration Kernel reference table;
  // absence permits the renderer's fenced transcript compatibility path.
  if (!stored) {
    return null
  }
  verifyStoredProviderResultReference(reference, stored)
  const materialized = readProviderResultMaterialization(reference, repository)
  if (materialized === undefined) {
    return null
  }
  if (typeof materialized !== 'string') {
    throw new Error('workflow_result_materialization_not_text')
  }
  return materialized
}

export function resolveArtifactValue(
  artifactId: string,
  expectedSha256: string,
  workflowRunId: string,
  getArtifactMetadata: (artifactId: string) => WorkflowArtifactMetadata | null
): JsonValue {
  const metadata = getArtifactMetadata(artifactId)
  if (!metadata) {
    throw new Error('workflow_artifact_not_found')
  }
  if (metadata.sha256 !== expectedSha256) {
    throw new Error('workflow_artifact_hash_conflict')
  }
  if (metadata.scope.kind !== 'workflow' || metadata.scope.id !== workflowRunId) {
    throw new Error('workflow_artifact_scope_mismatch')
  }
  return artifactMetadataValue(metadata)
}

export async function resolveNodeOutputValues(
  source: WorkflowNodeRun,
  run: WorkflowRunRecord,
  deps: WorkflowProviderResultResolverDeps,
  port: 'result' | 'artifacts' = 'result'
): Promise<JsonValue> {
  if (port === 'artifacts') {
    return resolveNodeArtifactValues(source, run, deps)
  }
  const expectedTaskScopeId = taskResultScopeId(source)
  // Reconciled dispatch evidence must not shadow provider replies or bypass business-value checks.
  const resultValueRefs = (source.valueRefs ?? []).filter(
    (rawReference) => !isTaskBusDispatchControlValueRef(ValueRefSchema.parse(rawReference))
  )
  if (resultValueRefs.length) {
    const values = resultValueRefs.map((rawReference) => {
      const reference = ValueRefSchema.parse(rawReference)
      const workflowOwned =
        reference.scope.kind === 'workflow' && reference.scope.id === run.workflowRunId
      const taskOwned =
        reference.scope.kind === 'task' && matchesTaskResultScopeId(source, reference.scope.id)
      if (workflowOwned && !workflowOutputOwnedByNode(reference, source, run)) {
        // Old workflow rows may predate schema-tagged node outputs; keep those readable only on
        // the legacy authority path. New native rows must prove the producer and result identity.
        if (run.executionAuthority !== undefined || reference.schemaId !== undefined) {
          throw new Error('workflow_value_ref_owner_mismatch')
        }
      } else if (!workflowOwned && !taskOwned) {
        throw new Error('workflow_value_ref_scope_mismatch')
      }
      return reference.value
    })
    return values.length === 1 ? values[0]! : values
  }
  if (source.resultRefs?.length) {
    if (!expectedTaskScopeId) {
      throw new Error('workflow_result_ref_task_scope_unavailable')
    }
    const values: JsonValue[] = []
    for (const reference of source.resultRefs) {
      values.push(await resolveProviderResult(reference, source, deps))
    }
    return values.length === 1 ? values[0]! : values
  }
  if (source.artifactRefs?.length) {
    return resolveNodeArtifactValues(source, run, deps)
  }
  throw new Error('workflow_node_output_empty')
}

function resolveNodeArtifactValues(
  source: WorkflowNodeRun,
  run: WorkflowRunRecord,
  deps: WorkflowProviderResultResolverDeps
): JsonValue {
  if (!taskResultScopeId(source)) {
    throw new Error('workflow_artifact_task_scope_unavailable')
  }
  const references = (source.artifactRefs ?? []).map((rawReference) =>
    ArtifactRefSchema.parse(rawReference)
  )
  if (references.length === 0) {
    throw new Error('workflow_node_artifacts_empty')
  }
  for (const reference of references) {
    if (reference.scope.kind !== 'task' || !matchesTaskResultScopeId(source, reference.scope.id)) {
      throw new Error('workflow_artifact_scope_mismatch')
    }
    if (reference.kind === 'studio_file' && !nativeLocalFileArtifactMatches(reference)) {
      throw new Error('workflow_artifact_file_changed')
    }
  }
  const values = references.map((reference) => {
    if (run.executionAuthority === undefined) {
      return artifactValue(reference)
    }
    if (!reference.sha256) {
      throw new Error('workflow_artifact_hash_required')
    }
    return resolveArtifactValue(
      reference.refId,
      reference.sha256.slice('sha256:'.length),
      run.workflowRunId,
      (artifactId) => deps.repository.getArtifactMetadata(artifactId)
    )
  })
  return values.length === 1 ? values[0]! : values
}

type ProviderResultRef = Extract<ResultRef, { kind: 'provider_message' }>

function verifiedProviderResultReference(
  input: unknown,
  expectedNode: WorkflowNodeRun | undefined,
  repository: Pick<WorkflowDataPlaneRepository, 'getReference'>
): ProviderResultRef {
  const reference = parseProviderResultReference(input, expectedNode)
  const stored = repository.getReference(reference.refId)
  if (!stored) {
    throw new Error('workflow_result_ref_not_found')
  }
  verifyStoredProviderResultReference(reference, stored)
  return reference
}

function parseProviderResultReference(
  input: unknown,
  expectedNode: WorkflowNodeRun | undefined
): ProviderResultRef {
  const reference = ResultRefSchema.parse(input)
  if (reference.kind !== 'provider_message') {
    throw new Error('workflow_result_ref_kind_unsupported')
  }
  if (
    reference.scope.kind !== 'task' ||
    (expectedNode && !matchesTaskResultScopeId(expectedNode, reference.scope.id))
  ) {
    throw new Error('workflow_result_ref_scope_mismatch')
  }
  return reference
}

function verifyStoredProviderResultReference(reference: ProviderResultRef, stored: unknown): void {
  const storedResult = ResultRefSchema.safeParse(stored)
  if (
    !storedResult.success ||
    storedResult.data.kind !== 'provider_message' ||
    !sameResultRef(storedResult.data, reference)
  ) {
    throw new Error('workflow_result_ref_identity_conflict')
  }
}

function readProviderResultMaterialization(
  reference: ProviderResultRef,
  repository: Pick<WorkflowDataPlaneRepository, 'getWorkflowResultMaterialization'>
): JsonValue | undefined {
  const stored = repository.getWorkflowResultMaterialization(reference.refId)
  if (!stored) {
    return undefined
  }
  const materialized = ValueRefSchema.parse(stored)
  if (
    materialized.scope.kind !== reference.scope.kind ||
    materialized.scope.id !== reference.scope.id
  ) {
    throw new Error('workflow_result_materialization_scope_mismatch')
  }
  if (materialized.schemaId !== 'workflow.provider-result.text.v1') {
    throw new Error('workflow_result_materialization_schema_mismatch')
  }
  return materialized.value
}

function sameResultRef(left: ProviderResultRef, right: ProviderResultRef): boolean {
  return (
    left.kind === right.kind &&
    left.refId === right.refId &&
    left.scope.kind === right.scope.kind &&
    left.scope.id === right.scope.id &&
    left.provider === right.provider &&
    left.sessionId === right.sessionId &&
    left.messageId === right.messageId &&
    left.ownerAgentId === right.ownerAgentId
  )
}
