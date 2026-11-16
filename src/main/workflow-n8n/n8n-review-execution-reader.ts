import type { NativeChatQueueAttempt } from '../native-chat/native-chat-message-queue-attempt'
import { n8nReviewAttemptScope } from './n8n-review-native-admission'
import { isDeepStrictEqual } from 'node:util'
import type { NativeChatQueueItem } from '../../shared/native-chat-message-queue'
import {
  WorkflowRunRecordSchema,
  type WorkflowNodeRun
} from '../../shared/agent-studio/workflow-types'
import type {
  WorkflowReviewExecutionReader,
  WorkflowReviewNodeIdentity
} from '../workflow/workflow-review-execution-reader'
import type { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import type { N8nReviewLaunch } from './n8n-review-launch-types'
import { n8nAgentTaskRequestKey, n8nNativeExecutionKey } from './n8n-native-agent-task'

export type N8nReviewQueueReader = {
  findManagedRequest(agentId: string, key: string): NativeChatQueueItem | null
  findManagedRequestAttempt(
    agentId: string,
    key: string,
    itemId?: string
  ): NativeChatQueueAttempt | null
}

/** Projects original native receipts and original engine observations, never inferred task state. */
export class N8nReviewExecutionReader implements WorkflowReviewExecutionReader {
  constructor(
    private readonly kernel: CollaborationKernelRepository,
    private readonly queue: N8nReviewQueueReader
  ) {}
  getExecutionIdentity(runId: string) {
    const launch = this.kernel.getN8nReviewLaunch(runId)
    if (!launch?.execution) {
      return null
    }
    return {
      nativeRunId: this.nativeRunId(launch),
      correlationId: launch.correlationId,
      definitionVersion: launch.definitionVersion,
      executionPlanHash: launch.executionPlanHash,
      n8nExecution: launch.execution
    }
  }
  getNodeExecutionIdentity(runId: string, nodeId: string): WorkflowReviewNodeIdentity | null {
    const launch = this.kernel.getN8nReviewLaunch(runId)
    const target = launch?.targets.find((entry) => entry.nodeId === nodeId)
    if (!launch?.execution || !target) {
      return null
    }
    const key = n8nAgentTaskRequestKey(
      {
        executionId: launch.execution.executionId,
        engineConnectionId: launch.engineConnectionId,
        nodeId,
        requestId: 'first',
        managedAgentId: target.binding.managedAgentId
      },
      launch.bridge.connectionId
    )
    const admission = this.kernel.getN8nReviewNativeAdmission(key)
    const attempt = this.queue.findManagedRequestAttempt(target.binding.managedAgentId, key)
    const item = attempt?.item
    if (
      !admission ||
      !item ||
      item.hostKey !== 'local' ||
      attempt?.original.idempotencyKey !== key ||
      attempt.original.id !== admission.queueItemId ||
      !isDeepStrictEqual(item.binding, target.binding) ||
      !isDeepStrictEqual(admission.admission.binding, target.binding) ||
      !isDeepStrictEqual(admission.admission.authority, target.authority) ||
      admission.origin.workflowRunId !== runId ||
      admission.origin.intentId !== launch.intentId ||
      item.text !== admission.admission.resolvedPrompt.prompt
    ) {
      return null
    }
    let scope: ReturnType<typeof n8nReviewAttemptScope>
    try {
      scope = n8nReviewAttemptScope(admission, item, attempt)
    } catch {
      return null
    }
    const refs = admission.outputRefs
    const completion =
      item.status === 'completed' &&
      item.turnId &&
      refs &&
      refs.nativeTurnId === item.turnId &&
      refs.queueItemId === item.id &&
      scope.inputReceipt.taskId === item.id &&
      scope.inputReceipt.dispatchId === item.id &&
      [refs.resultRef, ...refs.valueRefs, ...refs.artifactRefs].every((ref) =>
        isDeepStrictEqual(this.kernel.getReference(ref.refId), ref)
      )
        ? {
            dispatchId: item.id,
            turnId: item.turnId,
            resultRef: refs.resultRef,
            valueRefs: refs.valueRefs,
            inputReceipt: scope.inputReceipt
          }
        : null
    return {
      workflowRunId: runId,
      nativeRunId: this.nativeRunId(launch),
      nodeId,
      taskId: item.id,
      targetAgentId: target.binding.managedAgentId,
      provider: target.binding.agent,
      sessionId: target.binding.sessionId,
      ...(target.sessionCreation?.state === 'ready' ? { isolatedBinding: target.binding } : {}),
      authority: target.authority,
      completion
    }
  }
  get(runId: string) {
    const launch = this.kernel.getN8nReviewLaunch(runId)
    if (!launch) {
      return null
    }
    const engineStatus = launch.engineEvidence?.status
    const nodes = launch.definition.nodes.map((node): WorkflowNodeRun => {
      const identity = this.getNodeExecutionIdentity(runId, node.id)
      const target = launch.targets.find((entry) => entry.nodeId === node.id)
      const key =
        launch.execution && target
          ? n8nAgentTaskRequestKey(
              {
                executionId: launch.execution.executionId,
                engineConnectionId: launch.engineConnectionId,
                nodeId: node.id,
                requestId: 'first',
                managedAgentId: target.binding.managedAgentId
              },
              launch.bridge.connectionId
            )
          : null
      const item =
        key && target
          ? this.queue.findManagedRequestAttempt(target.binding.managedAgentId, key)?.item
          : null
      const admission = key ? this.kernel.getN8nReviewNativeAdmission(key) : null
      const status = identity?.completion
        ? 'completed'
        : !item
          ? 'queued'
          : item.status === 'failed'
            ? 'failed'
            : item.status === 'cancelled'
              ? 'cancelled'
              : 'running'
      const failureReason = launch.interruptedBeforeStartAt
        ? 'native_task_not_started'
        : n8nNodeFailureReason(status, engineStatus, item)
      return {
        nodeId: node.id,
        kind: node.kind,
        status,
        attempts: item ? 1 : 0,
        ...(failureReason ? { failureReason } : {}),
        ...(identity
          ? {
              taskId: identity.taskId,
              runId: identity.nativeRunId,
              dispatchId: identity.taskId,
              idempotencyKey: key ?? undefined
            }
          : {}),
        ...(identity?.completion && admission?.outputRefs
          ? {
              resultRefs: [admission.outputRefs.resultRef],
              valueRefs: admission.outputRefs.valueRefs,
              artifactRefs: admission.outputRefs.artifactRefs
            }
          : {}),
        updatedAt: item?.updatedAt ?? launch.observedAt ?? launch.createdAt,
        ...(item
          ? {
              nativeObservation: {
                status: item.status,
                ...(item.awaitingApproval === undefined
                  ? {}
                  : { awaitingApproval: item.awaitingApproval }),
                ...(item.lastProgressAt ? { lastProgressAt: item.lastProgressAt } : {})
              }
            }
          : {})
      }
    })
    const status =
      engineStatus === 'success' && nodes.every((node) => node.status === 'completed')
        ? 'completed'
        : engineStatus === 'error' || launch.interruptedBeforeStartAt
          ? 'failed'
          : // Original n8n startup recovery can mark a durable Wait crashed while
            // that same execution resumes. Preserve its evidence and reconcile;
            // this does not retry, replace or certify the original execution.
            engineStatus === 'crashed'
            ? 'blocked'
            : engineStatus === 'canceled'
              ? 'cancelled'
              : launch.triggerRequestedAt
                ? 'running'
                : 'queued'
    return WorkflowRunRecordSchema.parse({
      schemaVersion: 1,
      workflowRunId: runId,
      correlationId: launch.correlationId,
      definitionVersion: launch.definitionVersion,
      executionPlanHash: launch.executionPlanHash,
      executionAuthority: 'n8n',
      n8nExecution: launch.execution,
      definition: launch.definition,
      nodes,
      status,
      updatedAt: launch.observedAt ?? launch.createdAt
    })
  }
  list() {
    return this.kernel
      .listN8nReviewLaunches()
      .flatMap((launch) => this.get(launch.workflowRunId) ?? [])
  }
  private nativeRunId(launch: N8nReviewLaunch) {
    if (!launch.execution) {
      throw new Error('n8n_review_execution_unverifiable')
    }
    return n8nNativeExecutionKey(
      launch.bridge.connectionId,
      launch.execution.executionId,
      launch.engineConnectionId
    )
  }
}

/** Stable cause code for the lead: the queue's own error, or where the engine stopped. */
function n8nNodeFailureReason(
  status: WorkflowNodeRun['status'],
  engineStatus: string | undefined,
  item: { status: string; errorCode?: string } | null | undefined
): string | undefined {
  if (status === 'failed' || status === 'cancelled') {
    return item?.errorCode
  }
  if (engineStatus !== 'error' || status === 'completed') {
    return undefined
  }
  if (!item) {
    return 'native_task_not_started'
  }
  return item.errorCode ?? (item.status === 'completed' ? 'native_output_unverifiable' : undefined)
}
