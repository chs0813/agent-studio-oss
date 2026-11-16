import { nativeMessageFileArtifactRefs } from '../native-session/native-message-file-artifacts'
import { parseStructuredOutput, textFromMessage } from '../workflow/workflow-data-plane-utils'
import type { NativeChatMessage } from '../../shared/native-chat-types'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import type { ArtifactRef } from '../../shared/agent-studio/collaboration-kernel-types'
import { WorkflowTaskSpecSchema } from '../../shared/agent-studio/workflow-types'
import { nativeLocalFileArtifactRef } from '../native-session/native-local-file-artifacts'
import { materializeNativeWorkflowStructuredOutput } from '../workflow/native-workflow-structured-output'
import type { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import type { WorkflowDataPlane } from '../workflow/workflow-data-plane'
import {
  providerMessageResultRef,
  taskScopedArtifactRefs,
  uniqueArtifactRefs
} from '../task-bus/task-bus-native-event-refs'
import { nativeWorkflowOutputPersistence } from '../workflow/native-workflow-output-persistence'
import {
  N8nAgentTaskIdentitySchema,
  type N8nNativeAgentTasks,
  type N8nAgentTaskIdentity
} from './n8n-native-agent-task'
import { isDeepStrictEqual } from 'node:util'
import { fileURLToPath } from 'node:url'
import type { N8nReviewNativeAdmission } from './n8n-review-native-admission'
import { N8nNativeOutputReceiptSchema } from '../../shared/workflow-n8n-execution-outputs'
import { effectiveN8nEaselOutput, n8nEaselOutputContract } from './n8n-easel-output-contract'
import { z } from 'zod'
import { readNativeWorkflowArtifactJson } from '../workflow/native-workflow-artifact-json-output'
import type { WorkflowTaskSpec } from '../../shared/agent-studio/workflow-types'

const N8nOutputRequestSchema = N8nAgentTaskIdentitySchema.extend({
  output: WorkflowTaskSpecSchema.shape.output,
  expectedReceipt: N8nNativeOutputReceiptSchema.optional()
}).strict()

type NativeOutputDependencies = {
  tasks: N8nNativeAgentTasks
  repository: CollaborationKernelRepository
  dataPlane: WorkflowDataPlane
  reviewAdmission?: Pick<N8nReviewNativeAdmission, 'outputScope' | 'recordOutput'>
  readOutput(
    binding: NativeSessionBinding,
    turnId: string,
    text: string,
    finalMessageId?: string
  ): Promise<{
    messages: readonly NativeChatMessage[]
    artifactRefs: readonly ArtifactRef[]
  }>
}

/** Native receipts certify the turn; the existing kernel/data plane owns readable outputs. */
export class N8nNativeTaskOutput {
  constructor(private readonly deps: NativeOutputDependencies) {}

  async materializeEaselAttempt(input: unknown) {
    const request = N8nOutputRequestSchema.parse(input)
    const { output, expectedReceipt, ...identity } = request
    const item = await this.deps.tasks.status(identity)
    if (
      item?.easelRetry &&
      ['queued', 'dispatching', 'submitted', 'working'].includes(item.status)
    ) {
      if (expectedReceipt) {
        throw new Error('n8n_native_output_version_unverifiable')
      }
      effectiveN8nEaselOutput(n8nEaselOutputContract(output, identity.nodeId), item)
      return null
    }
    return this.materialize(input)
  }

  /** Reads the original final and exact report bytes without recording a successful output. */
  async easelBusinessFailure(
    identity: N8nAgentTaskIdentity,
    frozenOutput: WorkflowTaskSpec['output'],
    binding: NativeSessionBinding
  ) {
    const contract = n8nEaselOutputContract(frozenOutput, identity.nodeId)
    const item = await this.deps.tasks.status(identity)
    if (!item || item.status !== 'completed' || !item.turnId) {
      return null
    }
    if (!isDeepStrictEqual(item.binding, binding)) {
      throw new Error('n8n_easel_report_owner_mismatch')
    }
    const current = effectiveN8nEaselOutput(contract, item)
    if (!current?.schema) {
      throw new Error('n8n_easel_output_contract_mismatch')
    }
    const output = await this.deps.readOutput(
      item.binding,
      item.turnId,
      item.text,
      item.finalMessageId
    )
    const message = output.messages.findLast(
      (entry) =>
        entry.role === 'assistant' && entry.turnId === item.turnId && entry.phase !== 'commentary'
    )
    if (!message) {
      throw new Error('n8n_native_output_message_unverifiable')
    }
    const file = readNativeWorkflowArtifactJson({
      raw: textFromMessage(message),
      binding: item.binding,
      sourceId: item.id
    })
    const status = z.object({ status: z.string() }).parse(JSON.parse(file.raw)).status
    if (status === 'completed') {
      parseStructuredOutput(file.raw, current.schema)
      return null
    }
    const failureSchema = {
      ...current.schema,
      properties: {
        ...contract.schema.properties,
        artifactPath: {
          ...contract.schema.properties.artifactPath,
          enum: [
            item.easelRetry?.attemptReportPath ?? contract.schema.properties.artifactPath.enum[0]
          ]
        },
        status: { enum: ['blocked', 'failed'] }
      }
    }
    parseStructuredOutput(file.raw, failureSchema)
    if (
      file.artifactPath !==
      (item.easelRetry?.attemptReportPath ?? contract.schema.properties.artifactPath.enum[0])
    ) {
      throw new Error('n8n_easel_report_owner_mismatch')
    }
    return { item, reportPath: file.artifactPath, reportSha256: file.reference.sha256 }
  }

  async materialize(input: unknown) {
    const request = N8nOutputRequestSchema.parse(input)
    const identity = N8nAgentTaskIdentitySchema.parse({
      executionId: request.executionId,
      ...(request.engineConnectionId ? { engineConnectionId: request.engineConnectionId } : {}),
      nodeId: request.nodeId,
      requestId: request.requestId,
      managedAgentId: request.managedAgentId
    })
    const item = await this.deps.tasks.status(identity)
    if (!item || item.status !== 'completed' || !item.turnId) {
      throw new Error('n8n_native_output_turn_unverifiable')
    }
    const review = this.deps.reviewAdmission?.outputScope(identity, item)
    if (review && !isDeepStrictEqual(request.output, review.output)) {
      throw new Error('n8n_review_output_contract_mismatch')
    }
    const output = await this.deps.readOutput(
      item.binding,
      item.turnId,
      item.text,
      item.finalMessageId
    )
    const message = output.messages.findLast(
      (message) =>
        message.role === 'assistant' &&
        message.turnId === item.turnId &&
        message.phase !== 'commentary'
    )
    if (!message) {
      throw new Error('n8n_native_output_message_unverifiable')
    }
    const record = {
      taskId: item.id,
      runId: this.deps.tasks.executionKey(identity.executionId, identity.engineConnectionId),
      dispatchId: item.id,
      targetAgentId: identity.managedAgentId
    }
    const reference = providerMessageResultRef(record, item.binding, message)
    const workflowRunId = review?.workflowRunId ?? record.runId
    const structured = materializeNativeWorkflowStructuredOutput({
      workflowRunId,
      nodeId: identity.nodeId,
      output: effectiveN8nEaselOutput(request.output, item),
      message,
      resultRef: reference,
      providerBinding: item.binding
    })
    const declaredArtifacts =
      structured.capturedArtifactRefs ??
      structured.artifactPaths.map((rawPath) =>
        nativeLocalFileArtifactRef({
          binding: item.binding,
          rawPath,
          sourceId: `${record.runId}:${identity.nodeId}:${item.turnId}`
        })
      )
    if (declaredArtifacts.some((reference) => reference === null)) {
      throw new Error('workflow_declared_artifact_unavailable')
    }
    const reportedArtifacts = uniqueArtifactRefs([
      ...(item.artifactRefs ?? []),
      ...output.artifactRefs
    ])
    const providerArtifacts =
      reportedArtifacts.length || request.output?.mode === 'structured'
        ? reportedArtifacts
        : nativeMessageFileArtifactRefs(item.binding, {
            id: message.id,
            text: textFromMessage(message),
            phase: message.phase
          })
    const artifactRefs = taskScopedArtifactRefs(
      record,
      declaredArtifacts.length
        ? declaredArtifacts.filter((reference) => reference !== null)
        : providerArtifacts
    )
    const receipt = N8nNativeOutputReceiptSchema.parse({
      executionId: identity.executionId,
      nodeId: identity.nodeId,
      queueItemId: item.id,
      nativeTurnId: item.turnId,
      resultRef: reference,
      valueRefs: structured.valueRefs,
      artifactRefs
    })
    if (request.expectedReceipt) {
      if (!isDeepStrictEqual(receipt, request.expectedReceipt)) {
        throw new Error('n8n_native_output_version_mismatch')
      }
      for (const artifact of artifactRefs) {
        let current: ArtifactRef | null = null
        try {
          current = nativeLocalFileArtifactRef({
            binding: item.binding,
            rawPath: fileURLToPath(artifact.uri),
            sourceId: item.turnId,
            allowAbsolute: true
          })
        } catch {
          // Keep the original provider's workspace authority; never fall back to another host.
        }
        if (
          !current ||
          current.kind !== artifact.kind ||
          current.uri !== artifact.uri ||
          current.sha256 !== artifact.sha256 ||
          current.byteLength !== artifact.byteLength
        ) {
          throw new Error('n8n_native_output_version_unverifiable')
        }
      }
    }
    nativeWorkflowOutputPersistence(this.deps).persistProviderResult({
      reference,
      message,
      valueRefs: structured.valueRefs,
      updatedAt: item.updatedAt
    })
    this.deps.dataPlane.materializeArtifacts({
      run: { workflowRunId },
      record: {
        ...record,
        attempts: 1,
        updatedAt: item.updatedAt,
        artifactRefs
      }
    })
    this.deps.reviewAdmission?.recordOutput(identity, item, receipt)
    return receipt
  }
}
