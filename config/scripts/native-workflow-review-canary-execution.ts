import type { NativeSessionAdapter } from '../../src/shared/native-session-adapter-types'
import type { CollaborationKernelRepository } from '../../src/main/collaboration-kernel/collaboration-kernel-repository'
import type { OrchestrationDb } from '../../src/main/runtime/orchestration/db'
import type { ManagedAgentSource } from '../../src/main/startup/studio-orchestration-runtime'
import type { WorkflowDataPlane } from '../../src/main/workflow/workflow-data-plane'
import type { WorkflowReviewExecutionReader } from '../../src/main/workflow/workflow-review-execution-reader'
import { NativeWorkflowExecutionAuthority } from '../../src/main/workflow-v2/native-workflow-execution-authority'
import { nativeWorkflowOutputPersistence } from '../../src/main/workflow/native-workflow-output-persistence'
import { createN8nReviewCanaryExecution } from './n8n-review-canary-execution'
import type { ReviewCanaryExistingAgent } from './native-workflow-review-canary-roster'

export type ReviewCanaryOptions = {
  businessTask?: boolean
  injectedRequirement?: string
  workspaceWrite?: boolean
  executionEngine?: 'native' | 'n8n'
  existingAgents: ReadonlyMap<string, ReviewCanaryExistingAgent>
  coordinatorId: string
  executorId: string
  reviewerId: string
}

export type ReviewCanaryExecutionInput = {
  directory: string
  kernel: CollaborationKernelRepository
  orchestrationDb: OrchestrationDb
  agents: ManagedAgentSource
  adapters: ReadonlyMap<string, NativeSessionAdapter>
  dataPlane: WorkflowDataPlane
  onEvidence: (runId?: string) => void
}
export type ReviewCanaryExecution = {
  authority: WorkflowReviewExecutionReader & Pick<NativeWorkflowExecutionAuthority, 'startPrepared'>
  executionArtifacts?: { read: (runId: string, nodeId: string) => unknown }
  close: () => Promise<void>
}

/** The same business canary exercises either existing authority without copying its business flow. */
export async function createReviewCanaryExecution(
  input: ReviewCanaryExecutionInput,
  engine: 'native' | 'n8n' = 'native'
): Promise<ReviewCanaryExecution> {
  if (engine === 'n8n') {
    return createN8nReviewCanaryExecution(input)
  }
  return {
    authority: new NativeWorkflowExecutionAuthority({
      orchestrationDb: input.orchestrationDb,
      agents: input.agents,
      nativeSessionAdapters: input.adapters,
      workflowDataPlane: input.dataPlane,
      ...nativeWorkflowOutputPersistence({ repository: input.kernel, dataPlane: input.dataPlane }),
      onRunSettled: input.onEvidence
    }),
    close: async () => {}
  }
}
