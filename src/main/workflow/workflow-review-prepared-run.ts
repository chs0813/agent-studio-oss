import type { NativeOrchestrationWorkflowRunInput } from '../workflow-v2/native-workflow-published-run-input'
import { adaptWorkflowV2ToV1 } from '../workflow-v2/workflow-v2-runtime-adapter'
import type { WorkflowDefinition } from '../../shared/agent-studio/workflow-types'

export type WorkflowReviewPreparedRun =
  | NativeOrchestrationWorkflowRunInput
  | {
      request: NativeOrchestrationWorkflowRunInput['request']
      definition: WorkflowDefinition
      planHash: string
    }

export function readWorkflowReviewPreparedRun(input: WorkflowReviewPreparedRun) {
  return 'definition' in input
    ? { definition: input.definition, planHash: input.planHash, version: input.request.version }
    : {
        definition: adaptWorkflowV2ToV1(
          input.published.definition,
          input.plan,
          input.request.input
        ),
        planHash: input.plan.planHash,
        version: input.published.definition.version
      }
}
