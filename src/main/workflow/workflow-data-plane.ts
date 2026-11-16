import type {
  WorkflowResolvedPrompt,
  WorkflowPromptInput
} from '../../shared/agent-studio/workflow-input-receipt'
import { workflowPromptHash, workflowPromptInput } from './workflow-prompt-evidence'
import type { NativeChatMessage } from '../../shared/native-chat-types'
import type { JsonValue, WorkflowValueRefV2 } from '../../shared/agent-studio/workflow-v2-types'
import {
  ArtifactRefSchema,
  WorkflowArtifactMetadataSchema,
  ValueRefSchema,
  type ArtifactRef,
  type ResultRef,
  type ValueRef
} from '../../shared/agent-studio/collaboration-kernel-types'
import type { TaskBusRecord } from '../../shared/agent-studio/task-bus-types'
import type {
  WorkflowNodeDefinition,
  WorkflowNodeRun,
  WorkflowRunRecord,
  WorkflowTaskSpec
} from '../../shared/agent-studio/workflow-types'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import {
  readMaterializedProviderResult,
  resolveNodeOutputValues,
  resolveArtifactValue,
  resolveProviderResult,
  type WorkflowProviderResultResolverDeps,
  type WorkflowDataPlaneRepository
} from './workflow-data-plane-resolvers'
import {
  formatPromptValue,
  matchesTaskResultScopeId,
  parseBinding,
  parseStructuredOutput,
  readJsonPath,
  taskResultScopeId,
  textFromMessage,
  uniqueResultRefs,
  workflowOutputRefId
} from './workflow-data-plane-utils'

export type WorkflowDataPlaneDeps = Readonly<{
  repository: WorkflowDataPlaneRepository
  agents: WorkflowProviderResultResolverDeps['agents']
  readProviderMessages?: (binding: NativeSessionBinding) => Promise<readonly NativeChatMessage[]>
  now?: () => string
}>

export type WorkflowPromptResolutionInput = Readonly<{
  task: WorkflowTaskSpec
  run: WorkflowRunRecord
  node: WorkflowNodeRun
}>

export type WorkflowStructuredOutputInput = Readonly<{
  run: WorkflowRunRecord
  node: WorkflowNodeRun
  record: Pick<TaskBusRecord, 'resultRefs'>
}>

export type WorkflowArtifactMaterializationInput = Readonly<{
  run: Pick<WorkflowRunRecord, 'workflowRunId'>
  record: Pick<TaskBusRecord, 'taskId' | 'runId' | 'artifactRefs' | 'updatedAt'> &
    Pick<WorkflowNodeRun, 'attempts' | 'dispatchId'>
}>

export type WorkflowFanInInput = Readonly<{
  run: WorkflowRunRecord
  node: WorkflowNodeRun
  definition: WorkflowNodeDefinition
}>

/**
 * Workflow data plane. Control records retain references; this service
 * resolves only the value needed by the next node.
 */
export class WorkflowDataPlane {
  private readonly now: () => string

  constructor(private readonly deps: WorkflowDataPlaneDeps) {
    this.now = deps.now ?? (() => new Date().toISOString())
  }

  persistProviderMessage(input: {
    reference: ResultRef
    message: NativeChatMessage
    updatedAt?: string
  }): void {
    if (input.reference.kind !== 'provider_message' || input.message.role !== 'assistant') {
      return
    }
    const text = textFromMessage(input.message)
    if (!text) {
      return
    }
    try {
      this.deps.repository.putWorkflowResultMaterialization({
        resultRef: input.reference,
        value: text,
        updatedAt: input.updatedAt ?? this.now()
      })
    } catch (error) {
      console.warn('[workflow] provider result materialization failed', {
        resultRefId: input.reference.refId,
        error
      })
    }
  }

  readProviderResultMaterialization(reference: unknown): string | null {
    return readMaterializedProviderResult(reference, this.deps.repository)
  }

  async resolvePrompt(input: WorkflowPromptResolutionInput): Promise<string> {
    return (await this.resolvePromptWithEvidence(input)).prompt
  }

  async resolvePromptWithEvidence(
    input: WorkflowPromptResolutionInput
  ): Promise<WorkflowResolvedPrompt> {
    const values = new Map<string, JsonValue>()
    const inputs: WorkflowPromptInput[] = []
    for (const [name, rawReference] of Object.entries(input.task.bindings ?? {})) {
      const reference = parseBinding(rawReference)
      const value = await this.resolveBinding(reference, input.run)
      values.set(name, value)
      const evidence = workflowPromptInput(name, reference, value, input.run)
      if (evidence && input.task.prompt.includes(`{{${name}}}`)) {
        inputs.push(evidence)
      }
    }
    const resolvedPrompt = input.task.prompt.replace(
      /\{\{([A-Za-z0-9_.-]+)\}\}/g,
      (placeholder, name: string) => {
        const value = values.get(name)
        return value === undefined ? placeholder : formatPromptValue(value)
      }
    )
    const prompt = input.task.workContext
      ? `${input.task.workContext}\n\n${resolvedPrompt}`
      : resolvedPrompt
    return { prompt, promptSha256: workflowPromptHash(prompt), inputs }
  }

  async materializeFanIn(input: WorkflowFanInInput): Promise<ValueRef | null> {
    const fanIn = input.definition.fanIn
    if (!fanIn) {
      return null
    }
    if (fanIn.require !== 'all') {
      throw new Error('workflow_fan_in_min_success_not_supported')
    }
    const values: [string, JsonValue][] = []
    for (const [name, rawReference] of Object.entries(fanIn.inputs)) {
      values.push([name, await this.resolveBinding(parseBinding(rawReference), input.run)])
    }
    const value: JsonValue =
      fanIn.mode === 'array' ? values.map(([, resolved]) => resolved) : Object.fromEntries(values)
    return ValueRefSchema.parse({
      schemaVersion: 1,
      refId: workflowOutputRefId(input.run.workflowRunId, input.node.nodeId, value),
      kind: 'inline_json',
      scope: { kind: 'workflow', id: input.run.workflowRunId },
      schemaId: `workflow.fan-in.${fanIn.mode}.v1`,
      value
    })
  }

  async materializeStructuredOutput(
    input: WorkflowStructuredOutputInput
  ): Promise<ValueRef | null> {
    const definition = input.run.definition.nodes.find((entry) => entry.id === input.node.nodeId)
    const output = definition?.task?.output
    if (!output || output.mode !== 'structured') {
      return null
    }
    if (output.source === 'artifact_json') {
      throw new Error('workflow_artifact_json_native_binding_required')
    }
    const resultRefs = uniqueResultRefs(input.record.resultRefs ?? [])
    if (resultRefs.length !== 1) {
      throw new Error('workflow_structured_output_result_count_invalid')
    }
    const raw = await this.resolveResultRef(resultRefs[0]!, input.node)
    if (typeof raw !== 'string') {
      throw new Error('workflow_structured_output_not_text')
    }
    const value = parseStructuredOutput(raw, output.schema)
    return ValueRefSchema.parse({
      schemaVersion: 1,
      refId: workflowOutputRefId(
        input.run.workflowRunId,
        input.node.nodeId,
        value,
        resultRefs.map((reference) => reference.refId).join('|')
      ),
      kind: 'inline_json',
      scope: { kind: 'workflow', id: input.run.workflowRunId },
      schemaId: `workflow.output.${input.node.nodeId}`,
      value
    })
  }

  /**
   * Promote provider-neutral Task Bus artifact references into the workflow
   * metadata registry. The artifact body remains at the provider-owned URI;
   * this operation only records the verified identity needed by consumers.
   */
  materializeArtifacts(input: WorkflowArtifactMaterializationInput): ArtifactRef[] {
    const references = uniqueArtifactRefs(input.record.artifactRefs ?? [])
    if (references.length === 0) {
      return []
    }
    const expectedScopeId = taskResultScopeId(input.record)
    if (!expectedScopeId) {
      throw new Error('workflow_artifact_task_scope_unavailable')
    }
    const metadata = references.map((reference) => {
      if (!reference.sha256) {
        throw new Error('workflow_artifact_hash_required')
      }
      if (
        reference.scope.kind !== 'task' ||
        !matchesTaskResultScopeId(input.record, reference.scope.id)
      ) {
        throw new Error('workflow_artifact_scope_mismatch')
      }
      return WorkflowArtifactMetadataSchema.parse({
        schemaVersion: 1,
        // The URI remains provider-owned; refId identifies this durable artifact reference.
        artifactId: reference.refId,
        scope: { kind: 'workflow', id: input.run.workflowRunId },
        uri: reference.uri,
        mediaType: reference.mediaType,
        ...(reference.byteLength === undefined ? {} : { byteLength: reference.byteLength }),
        sha256: reference.sha256.slice('sha256:'.length),
        createdAt: input.record.updatedAt
      })
    })

    // Validate the complete batch before either table is mutated. The two
    // idempotent writes remain separately recoverable across a process crash.
    for (const [index, reference] of references.entries()) {
      this.deps.repository.putReference(reference)
      this.deps.repository.putArtifactMetadata(metadata[index]!)
    }
    return references
  }

  private async resolveBinding(
    reference: WorkflowValueRefV2,
    run: WorkflowRunRecord
  ): Promise<JsonValue> {
    if (reference.kind === 'literal') {
      return reference.value
    }
    if (reference.kind === 'node_output') {
      const source = run.nodes.find((entry) => entry.nodeId === reference.nodeId)
      if (!source || source.status !== 'completed') {
        throw new Error('workflow_node_output_not_ready')
      }
      if (reference.port !== 'result' && reference.port !== 'artifacts') {
        throw new Error('workflow_node_output_port_unsupported')
      }
      const value = await resolveNodeOutputValues(
        source,
        run,
        {
          repository: this.deps.repository,
          agents: this.deps.agents,
          ...(this.deps.readProviderMessages
            ? { readProviderMessages: this.deps.readProviderMessages }
            : {}),
          now: this.now
        },
        reference.port
      )
      return reference.path ? readJsonPath(value, reference.path) : value
    }
    if (reference.kind === 'artifact') {
      return resolveArtifactValue(
        reference.artifactId,
        reference.sha256,
        run.workflowRunId,
        (artifactId) => this.deps.repository.getArtifactMetadata(artifactId)
      )
    }
    if (reference.kind === 'review_round_input') {
      // Supplied from outside the run: main persisted it per run from verified review evidence.
      // Keyed by the run, so a late event or a sibling round cannot feed this run another round's
      // input; an absent row is a hard refusal rather than an empty prompt.
      const roundInput = this.deps.repository.getWorkflowReviewRoundInput(run.workflowRunId)
      if (!roundInput) {
        throw new Error('workflow_review_round_input_missing')
      }
      return roundInput
    }
    throw new Error('workflow_v2_runtime_binding_unsupported')
  }

  private resolveResultRef(input: ResultRef, node?: WorkflowNodeRun): Promise<JsonValue> {
    return resolveProviderResult(input, node, {
      repository: this.deps.repository,
      agents: this.deps.agents,
      readProviderMessages: this.deps.readProviderMessages,
      now: this.now
    })
  }
}

function uniqueArtifactRefs(references: readonly unknown[]): ArtifactRef[] {
  const byId = new Map<string, ArtifactRef>()
  for (const input of references) {
    const reference = ArtifactRefSchema.parse(input)
    const existing = byId.get(reference.refId)
    if (existing && JSON.stringify(existing) !== JSON.stringify(reference)) {
      throw new Error('workflow_artifact_identity_conflict')
    }
    if (!existing) {
      byId.set(reference.refId, reference)
    }
  }
  return [...byId.values()]
}
