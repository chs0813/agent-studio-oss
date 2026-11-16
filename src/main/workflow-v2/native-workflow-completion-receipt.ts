import { z } from 'zod'
import {
  ResultRefSchema,
  ValueRefSchema
} from '../../shared/agent-studio/collaboration-kernel-types'
import { NativeWorkflowInputReceiptSchema } from '../../shared/agent-studio/workflow-input-receipt'
import type { OrchestrationDb } from '../runtime/orchestration/db'
import { taskBusAttemptScopeId } from '../task-bus/task-bus-native-event-refs'

const completedResult = z.object({
  turnId: z.string().min(1).max(240),
  resultRefs: z.tuple([ResultRefSchema]),
  valueRefs: z.array(ValueRefSchema).default([]),
  inputReceipt: NativeWorkflowInputReceiptSchema.optional()
})

/** Read the original terminal task; a projected completed node is not its receipt. */
export function readNativeWorkflowCompletionReceipt(
  db: OrchestrationDb,
  identity: {
    workflowRunId?: string
    nodeId?: string
    taskId: string
    nativeRunId: string
    targetAgentId: string
    provider: string
    sessionId: string
  }
) {
  const task = db.getTask(identity.taskId)
  const dispatch = db.getDispatchContext(identity.taskId)
  if (
    !task ||
    task.status !== 'completed' ||
    task.run_id !== identity.nativeRunId ||
    !task.result ||
    !dispatch ||
    dispatch.status !== 'completed' ||
    dispatch.task_id !== task.id ||
    dispatch.run_id !== task.run_id
  ) {
    return null
  }
  try {
    const parsed = completedResult.safeParse(JSON.parse(task.result))
    if (!parsed.success) {
      return null
    }
    const result = parsed.data.resultRefs[0]
    if (
      result.kind !== 'provider_message' ||
      result.provider !== identity.provider ||
      result.sessionId !== identity.sessionId ||
      result.ownerAgentId !== identity.targetAgentId ||
      result.scope.kind !== 'task' ||
      result.scope.id !== taskBusAttemptScopeId(task.id, task.run_id, dispatch.id)
    ) {
      return null
    }
    const inputReceipt = parsed.data.inputReceipt
    if (
      inputReceipt &&
      (inputReceipt.workflowRunId !== identity.workflowRunId ||
        inputReceipt.nodeId !== identity.nodeId ||
        inputReceipt.taskId !== task.id ||
        inputReceipt.dispatchId !== dispatch.id ||
        inputReceipt.targetAgentId !== identity.targetAgentId ||
        inputReceipt.provider !== identity.provider ||
        inputReceipt.sessionId !== identity.sessionId)
    ) {
      return null
    }
    return {
      dispatchId: dispatch.id,
      turnId: parsed.data.turnId,
      resultRef: result,
      valueRefs: parsed.data.valueRefs,
      ...(inputReceipt ? { inputReceipt } : {})
    }
  } catch {
    return null
  }
}
