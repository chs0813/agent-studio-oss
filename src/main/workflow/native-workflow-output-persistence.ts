import type { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import type { WorkflowDataPlane } from './workflow-data-plane'
import type {
  ArtifactRef,
  ResultRef,
  ValueRef
} from '../../shared/agent-studio/collaboration-kernel-types'
import type { NativeChatMessage } from '../../shared/native-chat-types'

export type NativeWorkflowOutputPersistence = {
  persistProviderResult(input: {
    reference: ResultRef
    message: NativeChatMessage
    valueRefs: ValueRef[]
    updatedAt: string
  }): void
  persistProviderArtifacts(input: {
    workflowRunId: string
    taskId: string
    runId: string
    dispatchId: string
    attempts: number
    artifactRefs: ArtifactRef[]
    updatedAt: string
  }): void
}

/** Keep execution state with its existing owner while the shared kernel owns result/artifact data. */
export function nativeWorkflowOutputPersistence(input: {
  repository: CollaborationKernelRepository
  dataPlane: WorkflowDataPlane
}): NativeWorkflowOutputPersistence {
  return {
    persistProviderResult: (result) => {
      input.repository.putReference(result.reference)
      input.dataPlane.persistProviderMessage(result)
      if (!input.dataPlane.readProviderResultMaterialization(result.reference)) {
        throw new Error('workflow_native_provider_result_materialization_failed')
      }
      // A failed registration must not leave a completed task with an unreadable draft.
      for (const valueRef of result.valueRefs) {
        input.repository.putReference(valueRef)
      }
    },
    persistProviderArtifacts: (artifacts) => {
      input.dataPlane.materializeArtifacts({
        run: { workflowRunId: artifacts.workflowRunId },
        record: {
          taskId: artifacts.taskId,
          runId: artifacts.runId,
          dispatchId: artifacts.dispatchId,
          attempts: artifacts.attempts,
          artifactRefs: artifacts.artifactRefs,
          updatedAt: artifacts.updatedAt
        }
      })
    }
  }
}
