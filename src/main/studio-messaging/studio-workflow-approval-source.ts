import {
  StudioWorkflowApprovalActionSchema,
  type StudioWorkflowApprovalAction
} from '../../shared/studio-workflow-approval'
import type { StudioApprovalDependencies } from './studio-approval-dependencies'

export function readWorkflowApprovalSource(
  input: StudioWorkflowApprovalAction,
  deps: StudioApprovalDependencies
) {
  const action = StudioWorkflowApprovalActionSchema.parse(input)
  const source = deps.workflowApprovalSource?.(action)
  if (!source) {
    throw new Error('studio_workflow_approval_owner_unavailable')
  }
  if (
    JSON.stringify(StudioWorkflowApprovalActionSchema.parse(source.action)) !==
    JSON.stringify(action)
  ) {
    throw new Error('studio_workflow_approval_source_changed')
  }
  return source
}

export function workflowApprovalRequest(
  input: StudioWorkflowApprovalAction,
  deps: StudioApprovalDependencies
) {
  const source = readWorkflowApprovalSource(input, deps)
  return [
    source.action.agentId,
    source.action.roomId,
    { category: 'workflow', title: source.title, detail: source.detail },
    `workflow-approval:${source.action.gateId}:${source.action.sourceHash}`,
    { workflow: source }
  ] as const
}
