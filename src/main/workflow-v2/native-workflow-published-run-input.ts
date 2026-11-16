import type {
  WorkflowDefinitionV2Record,
  WorkflowExecutionPlan,
  WorkflowV2RunRequest
} from '../../shared/agent-studio/workflow-v2-types'
import type { NativeSessionPreparation } from '../../shared/native-session-preparation'
export type NativeWorkflowExecutionWorkspace = NonNullable<
  NativeSessionPreparation['executionWorkspace']
>

/** Immutable input shared by native execution, session preparation and review. */
export type NativeOrchestrationWorkflowRunInput = Readonly<{
  request: WorkflowV2RunRequest
  published: WorkflowDefinitionV2Record
  plan: WorkflowExecutionPlan
  workContext?: string
  /** Project workspace facts from the original ticket owner, never renderer binding metadata. */
  executionWorkspaces?: ReadonlyMap<string, NativeWorkflowExecutionWorkspace>
}>
