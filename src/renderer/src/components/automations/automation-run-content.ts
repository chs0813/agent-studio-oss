import type { AutomationRun } from '../../../../shared/automations-types'
import {
  WORKFLOW_AUTOMATION_CONCURRENCY_LIMIT_ERROR,
  WORKFLOW_AUTOMATION_N8N_MIGRATION_REQUIRED_ERROR,
  WORKFLOW_AUTOMATION_N8N_UNAVAILABLE_ERROR,
  WORKFLOW_AUTOMATION_WINDOW_UNAVAILABLE_ERROR,
  WORKFLOW_RUN_FAILURE_ERRORS
} from '../../../../shared/automation-workflow-run'
import { translate } from '@/i18n/i18n'

function getLocalizedWorkflowError(error: string | null): string | null {
  switch (error) {
    case null:
      return null
    case WORKFLOW_AUTOMATION_N8N_MIGRATION_REQUIRED_ERROR:
      return translate(
        'auto.components.automations.AutomationRunLabels.workflowN8nMigrationRequired',
        'Migrate this saved workflow binding to n8n before starting another run.'
      )
    case WORKFLOW_AUTOMATION_N8N_UNAVAILABLE_ERROR:
      return translate(
        'auto.components.automations.AutomationRunLabels.workflowN8nUnavailable',
        'The n8n service is unavailable. Connect the workflow service before running it.'
      )
    case WORKFLOW_AUTOMATION_CONCURRENCY_LIMIT_ERROR:
      return translate(
        'auto.components.automations.AutomationRunLabels.workflowConcurrencyLimited',
        'A Workflow run is already active. This trigger was skipped.'
      )
    case WORKFLOW_AUTOMATION_WINDOW_UNAVAILABLE_ERROR:
      return translate(
        'auto.components.automations.AutomationRunLabels.workflowWindowUnavailable',
        'Workflow automations require a Workflow-capable Orca window.'
      )
    case WORKFLOW_RUN_FAILURE_ERRORS.failed:
      return translate(
        'auto.components.automations.AutomationRunLabels.workflowRunFailed',
        'Workflow run failed.'
      )
    case WORKFLOW_RUN_FAILURE_ERRORS.blocked:
      return translate(
        'auto.components.automations.AutomationRunLabels.workflowRunBlocked',
        'Workflow run was blocked.'
      )
    case WORKFLOW_RUN_FAILURE_ERRORS.cancelled:
      return translate(
        'auto.components.automations.AutomationRunLabels.workflowRunCancelled',
        'Workflow run was cancelled.'
      )
    default:
      return null
  }
}

export function getAutomationRunContent(run: AutomationRun): string {
  const savedOutput = run.outputSnapshot?.content.trim()
  if (savedOutput) {
    return run.outputSnapshot?.content ?? savedOutput
  }
  if (run.precheckResult) {
    const output = [run.precheckResult.stderr.trim(), run.precheckResult.stdout.trim()]
      .filter(Boolean)
      .join('\n\n')
    if (output) {
      return output
    }
  }
  const localizedWorkflowError = getLocalizedWorkflowError(run.error)
  return (
    localizedWorkflowError ??
    run.error ??
    run.usage?.unavailableMessage ??
    translate(
      'auto.components.automations.AutomationRunLabels.noOutput',
      'No output content available.'
    )
  )
}
