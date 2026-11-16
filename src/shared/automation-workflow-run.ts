import type { WorkflowRunRecord } from './agent-studio/workflow-types'
import type { AutomationRunStatus } from './automations-types'

export const WORKFLOW_AUTOMATION_N8N_MIGRATION_REQUIRED_ERROR =
  'workflow_automation_n8n_migration_required'
export const WORKFLOW_AUTOMATION_N8N_UNAVAILABLE_ERROR = 'n8n_automation_service_unavailable'

export const WORKFLOW_AUTOMATION_CONCURRENCY_LIMIT_ERROR = 'workflow_automation_concurrency_limit'
export const WORKFLOW_AUTOMATION_WINDOW_UNAVAILABLE_ERROR = 'workflow_automation_window_unavailable'

export const WORKFLOW_RUN_FAILURE_ERRORS = {
  failed: 'workflow_run_failed',
  blocked: 'workflow_run_blocked',
  cancelled: 'workflow_run_cancelled'
} as const

/** Stable cross-record identity: retries of one Automation occurrence reuse one Workflow run. */
export function getAutomationWorkflowRunId(automationId: string, automationRunId: string): string {
  return `automation:${automationId}:run:${automationRunId}`
}

export function isTerminalWorkflowRunStatus(status: WorkflowRunRecord['status']): boolean {
  return (
    status === 'completed' || status === 'failed' || status === 'blocked' || status === 'cancelled'
  )
}

/** Map Workflow's execution authority to the existing Automation history state. */
export function automationStatusForWorkflowRun(
  status: WorkflowRunRecord['status']
): AutomationRunStatus | null {
  if (status === 'completed') {
    return 'completed'
  }
  if (status === 'failed' || status === 'blocked' || status === 'cancelled') {
    return 'dispatch_failed'
  }
  return null
}

export function workflowRunFailureMessage(status: WorkflowRunRecord['status']): string | null {
  if (status === 'failed' || status === 'blocked' || status === 'cancelled') {
    // Why: history persists a stable code so each UI locale can render the error itself.
    return WORKFLOW_RUN_FAILURE_ERRORS[status]
  }
  return null
}
