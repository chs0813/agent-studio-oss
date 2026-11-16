import { selectNativeWorkflowAssistantMessage } from './native-workflow-assistant-message'
import { resolveNativeWorkflowInput } from './native-workflow-input-receipt'
import type {
  NativeSessionAdapter,
  NativeSessionBinding,
  NativeSessionEvent
} from '../../shared/native-session-adapter-types'
import type { NativeChatMessage } from '../../shared/native-chat-types'
import type {
  ArtifactRef,
  ResultRef,
  ValueRef
} from '../../shared/agent-studio/collaboration-kernel-types'
import type {
  NativeWorkflowInputReceipt,
  WorkflowResolvedPrompt
} from '../../shared/agent-studio/workflow-input-receipt'
import type { WorkflowTaskSpec } from '../../shared/agent-studio/workflow-types'
import type { OrchestrationDb } from '../runtime/orchestration/db'
import { NESTED_WORKER_MAX_DEPTH_DEFAULT } from '../../shared/nested-worker-depth'
import { nativeSessionRef } from '../task-bus/task-bus-native-session'
import { nativeLocalFileArtifactRef } from '../native-session/native-local-file-artifacts'
import {
  providerMessageResultRef,
  taskScopedArtifactRefs,
  uniqueArtifactRefs
} from '../task-bus/task-bus-native-event-refs'
import type { NativeWorkflowTurnRegistry } from './native-workflow-active-turns'
import type { NativeWorkflowExecutionBinding } from './native-workflow-execution-binding-repository'
import { materializeNativeWorkflowStructuredOutput } from '../workflow/native-workflow-structured-output'
import { recordNativeWorkflowNodeDiagnostic } from './native-workflow-node-diagnostics'
import { selectNativeWorkflowTurnModel } from './native-workflow-turn-model'

type NativeResult = {
  turnId: string
  resultRefs: ResultRef[]
  artifactRefs: ArtifactRef[]
  valueRefs: ValueRef[]
  inputReceipt?: NativeWorkflowInputReceipt
}

type ProviderAttemptFailure = {
  status: 'failed'
  reason: string
  sendStarted: boolean
  promptResolved: boolean
}

type ProviderAttemptOutcome = { status: 'completed' } | ProviderAttemptFailure

/** The single node whose provider turn this call drives. */
type NativeWorkflowNodeTurnTarget = {
  nodeId: string
  taskId: string
  targetAgentId: string
}

export async function executeNativeWorkflowProviderTurn(input: {
  db: OrchestrationDb
  workflowBinding: NativeWorkflowExecutionBinding
  /** The executed node; the run binding stays the owner of run-level facts. */
  node: NativeWorkflowNodeTurnTarget
  providerBinding: NativeSessionBinding
  adapter: NativeSessionAdapter
  prompt: string | Promise<string | WorkflowResolvedPrompt>
  maxAttempts: number
  /** Node-scoped owner of this run's in-flight turns and their cancellation requests. */
  turns: NativeWorkflowTurnRegistry
  persistProviderResult?: (input: {
    reference: ResultRef
    message: NativeChatMessage
    valueRefs: ValueRef[]
    updatedAt: string
  }) => void
  persistProviderArtifacts?: (input: {
    workflowRunId: string
    taskId: string
    runId: string
    dispatchId: string
    attempts: number
    artifactRefs: ArtifactRef[]
    updatedAt: string
  }) => void
  taskOutput: WorkflowTaskSpec['output']
  timestamp: () => string
}): Promise<void> {
  const startedAt = performance.now()
  try {
    for (let attempt = 1; attempt <= input.maxAttempts; attempt += 1) {
      if (isTaskTerminal(input.db, input.node.taskId)) {
        return
      }
      const dispatch = createDispatch(input)
      if (!dispatch) {
        return
      }
      const attempts = dispatchAttemptCount(input.db, input.node.taskId)
      const outcome = await executeProviderAttempt(input, dispatch.id, attempts)
      if (outcome.status === 'completed') {
        return
      }
      if (
        input.turns.isCancellationRequested(
          input.workflowBinding.workflow_run_id,
          input.node.nodeId
        ) ||
        isTaskTerminal(input.db, input.node.taskId)
      ) {
        return
      }
      const canRetry =
        input.adapter.supportsSendGuard === true &&
        outcome.promptResolved &&
        !outcome.sendStarted &&
        attempt < input.maxAttempts
      if (!canRetry) {
        failTask(input.db, input.node.taskId, outcome.reason)
        return
      }
      try {
        // Why: each retry is a new native attempt; the failed Dispatch remains durable evidence.
        input.db.failDispatch(dispatch.id, outcome.reason)
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error)
        failTask(input.db, input.node.taskId, `workflow_native_retry_settlement_failed:${reason}`)
        return
      }
    }
  } finally {
    input.turns.closeTurn(input.workflowBinding.workflow_run_id, input.node.nodeId)
    input.turns.clearCancellation(input.workflowBinding.workflow_run_id, input.node.nodeId)
    recordNativeWorkflowNodeDiagnostic({
      getStatus: () => input.db.getTask(input.node.taskId)?.status,
      workflowRunId: input.workflowBinding.workflow_run_id,
      nodeId: input.node.nodeId,
      targetAgentId: input.node.targetAgentId,
      providerBinding: input.providerBinding,
      durationMs: performance.now() - startedAt
    })
  }
}

function createDispatch(
  input: Parameters<typeof executeNativeWorkflowProviderTurn>[0]
): ReturnType<OrchestrationDb['createDispatchContext']> | null {
  try {
    return input.db.createDispatchContext({
      taskId: input.node.taskId,
      assigneeHandle: `provider:${input.providerBinding.agent}:${nativeSessionRef(input.providerBinding)}`,
      creator: { kind: 'system' },
      maxDepth: NESTED_WORKER_MAX_DEPTH_DEFAULT
    })
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    failTask(input.db, input.node.taskId, reason)
    return null
  }
}

async function executeProviderAttempt(
  input: Parameters<typeof executeNativeWorkflowProviderTurn>[0],
  dispatchId: string,
  attempts: number
): Promise<ProviderAttemptOutcome> {
  const frames: NativeSessionEvent[] = []
  const unsubscribe = input.adapter.onEvent((event) => {
    if (nativeSessionRef(input.providerBinding) === nativeSessionRef(event.binding)) {
      frames.push(event)
    }
  })
  let sendStarted = false
  let promptResolved = false
  input.turns.openTurn(input.workflowBinding.workflow_run_id, input.node.nodeId, {
    adapter: input.adapter,
    binding: input.providerBinding
  })
  try {
    const { prompt, inputReceipt } = resolveNativeWorkflowInput(await input.prompt, {
      workflowRunId: input.workflowBinding.workflow_run_id,
      nodeId: input.node.nodeId,
      taskId: input.node.taskId,
      dispatchId,
      targetAgentId: input.node.targetAgentId,
      provider: input.providerBinding.agent,
      sessionId: input.providerBinding.sessionId
    })
    promptResolved = true
    const selected = await selectNativeWorkflowTurnModel(input.providerBinding, input.adapter)
    assertTurnActive(input)
    const receipt =
      input.adapter.supportsSendGuard === true
        ? await input.adapter.sendWithReceipt!(selected, prompt, {
            beforeSend: () => {
              assertTurnActive(input)
              sendStarted = true
            }
          })
        : await input.adapter.sendWithReceipt!(selected, prompt)
    assertTurnActive(input)
    const message = selectNativeWorkflowAssistantMessage(
      frames,
      receipt.turnId,
      input.adapter.exactSessionTurn === true
    )
    if (!message) {
      throw new Error('workflow_native_provider_result_missing')
    }
    const recordIdentity = {
      taskId: input.node.taskId,
      runId: input.workflowBinding.native_run_id,
      dispatchId,
      targetAgentId: input.node.targetAgentId
    }
    const reference = providerMessageResultRef(recordIdentity, input.providerBinding, message)
    const structuredOutput = materializeNativeWorkflowStructuredOutput({
      workflowRunId: input.workflowBinding.workflow_run_id,
      nodeId: input.node.nodeId,
      output: input.taskOutput,
      message,
      resultRef: reference,
      providerBinding: input.providerBinding
    })
    const declaredArtifacts =
      structuredOutput.capturedArtifactRefs ??
      structuredOutput.artifactPaths.map((rawPath) =>
        nativeLocalFileArtifactRef({
          binding: input.providerBinding,
          rawPath,
          sourceId: `${input.workflowBinding.workflow_run_id}:${input.node.nodeId}`
        })
      )
    if (declaredArtifacts.some((reference) => reference === null)) {
      throw new Error('workflow_declared_artifact_unavailable')
    }
    const artifactRefs = taskScopedArtifactRefs(
      recordIdentity,
      declaredArtifacts.length
        ? declaredArtifacts.filter((reference) => reference !== null)
        : uniqueArtifactRefs(frames.flatMap((frame) => frame.artifactRefs ?? []))
    )
    const updatedAt = input.timestamp()
    input.persistProviderResult?.({
      reference,
      message,
      valueRefs: structuredOutput.valueRefs,
      updatedAt
    })
    if (artifactRefs.length > 0) {
      if (!input.persistProviderArtifacts) {
        throw new Error('workflow_native_artifact_materializer_unavailable')
      }
      input.persistProviderArtifacts({
        workflowRunId: input.workflowBinding.workflow_run_id,
        taskId: input.node.taskId,
        runId: input.workflowBinding.native_run_id,
        dispatchId,
        attempts,
        artifactRefs,
        updatedAt
      })
    }
    const result: NativeResult = {
      turnId: receipt.turnId,
      resultRefs: [reference],
      artifactRefs,
      valueRefs: structuredOutput.valueRefs,
      ...(inputReceipt ? { inputReceipt } : {})
    }
    input.db.updateTaskStatus(input.node.taskId, 'completed', JSON.stringify(result))
    return { status: 'completed' }
  } catch (error) {
    return {
      status: 'failed',
      reason: error instanceof Error ? error.message : String(error),
      sendStarted,
      promptResolved
    }
  } finally {
    unsubscribe()
    input.turns.closeTurn(input.workflowBinding.workflow_run_id, input.node.nodeId)
  }
}

function assertTurnActive(input: Parameters<typeof executeNativeWorkflowProviderTurn>[0]): void {
  if (
    input.turns.isCancellationRequested(input.workflowBinding.workflow_run_id, input.node.nodeId) ||
    isTaskTerminal(input.db, input.node.taskId)
  ) {
    throw new Error('workflow_native_cancelled')
  }
}

function dispatchAttemptCount(db: OrchestrationDb, taskId: string): number {
  const row = db.db
    .prepare('SELECT COUNT(*) AS count FROM dispatch_contexts WHERE task_id = ?')
    .get(taskId)
  if (!row || typeof row !== 'object' || !('count' in row) || typeof row.count !== 'number') {
    throw new Error('workflow_native_dispatch_attempt_count_unavailable')
  }
  return row.count
}

function failTask(db: OrchestrationDb, taskId: string, reason: string): void {
  const task = db.getTask(taskId)
  if (!task || ['completed', 'failed', 'blocked'].includes(task.status)) {
    return
  }
  db.updateTaskStatus(taskId, 'failed', reason)
}

function isTaskTerminal(db: OrchestrationDb, taskId: string): boolean {
  const status = db.getTask(taskId)?.status
  return status === 'completed' || status === 'failed' || status === 'blocked'
}
