import type { ResultRef, ValueRef } from '../../shared/agent-studio/collaboration-kernel-types'
import type { NativeWorkflowInputReceipt } from '../../shared/agent-studio/workflow-input-receipt'
import type { WorkflowRunRecord } from '../../shared/agent-studio/workflow-types'
import type { WorkflowReviewN8nIdentity } from '../../shared/agent-studio/workflow-review-n8n-identity'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'

/** Review consumes host-authenticated execution evidence, independently of the DAG driver. */
export type WorkflowReviewExecutionIdentity = {
  nativeRunId: string
  correlationId: string
  definitionVersion: number
  executionPlanHash: string
  n8nExecution?: WorkflowReviewN8nIdentity
}

export type WorkflowReviewNodeIdentity = {
  workflowRunId: string
  nativeRunId: string
  nodeId: string
  taskId: string
  targetAgentId: string
  provider: string
  sessionId: string
  /** Only a creation-owned child verified against the original launch, admission and queue. */
  isolatedBinding?: NativeSessionBinding
  authority: { executionHostId: string; approvedRoot: string } | null
  completion: {
    dispatchId: string
    turnId: string
    resultRef: ResultRef
    valueRefs: ValueRef[]
    inputReceipt?: NativeWorkflowInputReceipt
  } | null
}

export type WorkflowReviewExecutionReader = {
  get(workflowRunId: string): WorkflowRunRecord | null
  getExecutionIdentity(workflowRunId: string): WorkflowReviewExecutionIdentity | null
  getNodeExecutionIdentity(workflowRunId: string, nodeId: string): WorkflowReviewNodeIdentity | null
}
