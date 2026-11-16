import type { WorkflowRunRecord } from '../../shared/agent-studio/workflow-types'
import type { StudioOrchestrationOwner } from '../startup/studio-orchestration-owner'

/** Read accepted legacy runs from their original process owner; never compile or start a new run. */
export function createNativeWorkflowAutomationHistoryReader(input: {
  authority: Pick<StudioOrchestrationOwner['nativeWorkflowAuthority'], 'list'>
}): () => WorkflowRunRecord[] {
  return () => input.authority.list()
}
