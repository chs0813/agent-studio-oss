import type {
  AutomationDispatchRequest,
  AutomationDispatchResult
} from '../../../shared/automations-types'
import { translate } from '@/i18n/i18n'
import {
  automationStatusForWorkflowRun,
  WORKFLOW_AUTOMATION_N8N_MIGRATION_REQUIRED_ERROR,
  getAutomationWorkflowRunId,
  isTerminalWorkflowRunStatus,
  workflowRunFailureMessage
} from '../../../shared/automation-workflow-run'
import { isAutomationWorkflowRef } from '../../../shared/automation-workflow-ref'
import type { WorkflowRunRecord } from '../../../shared/agent-studio/workflow-types'

const WORKFLOW_STATUS_POLL_MS = 750
const WORKFLOW_STATUS_POLL_MAX_MS = 15_000

function waitForWorkflowStatus(): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, WORKFLOW_STATUS_POLL_MS))
}

function matchesRetainedRun(
  record: WorkflowRunRecord,
  workflowRunId: string,
  workflowId: string,
  version: number
): boolean {
  return (
    record.workflowRunId === workflowRunId &&
    record.definition.workflowId === workflowId &&
    (record.definitionVersion === undefined || record.definitionVersion === version)
  )
}

async function waitForWorkflowTerminal(
  workflowRunId: string,
  workflowId: string,
  version: number
): Promise<WorkflowRunRecord | null> {
  const deadline = Date.now() + WORKFLOW_STATUS_POLL_MAX_MS
  while (Date.now() < deadline) {
    await waitForWorkflowStatus()
    const current = await window.api.workflow.get(workflowRunId)
    if (current && !matchesRetainedRun(current, workflowRunId, workflowId, version)) {
      return null
    }
    if (current && isTerminalWorkflowRunStatus(current.status)) {
      return current
    }
  }
  return null
}

export async function handleWorkflowAutomationDispatch({
  automation,
  run,
  markDispatchResult
}: AutomationDispatchRequest & {
  markDispatchResult: (result: AutomationDispatchResult) => Promise<void>
}): Promise<void> {
  const workflowRef = automation.workflowRef
  if (!isAutomationWorkflowRef(workflowRef)) {
    await markDispatchResult({
      runId: run.id,
      status: 'dispatch_failed',
      sessionKind: 'workflow',
      workflowRunId: run.workflowRunId ?? null,
      error: translate(
        'auto.components.automations.AutomationEditorPromptSection.workflowReferenceInvalid',
        'Automation workflow reference is invalid.'
      )
    })
    return
  }
  // The process owner dispatches and reconciles native/n8n runs, even with a window attached.
  if (workflowRef.executionAuthority !== undefined) {
    return
  }
  if (!run.workflowRunId && run.status === 'pending') {
    await markDispatchResult({
      runId: run.id,
      status: 'skipped_unavailable',
      sessionKind: 'workflow',
      workflowRunId: null,
      error: WORKFLOW_AUTOMATION_N8N_MIGRATION_REQUIRED_ERROR
    })
    return
  }
  const workflowRunId = run.workflowRunId ?? getAutomationWorkflowRunId(automation.id, run.id)
  try {
    const workflowRun = await window.api.workflow.get(workflowRunId)
    if (!workflowRun && !run.workflowRunId) {
      await markDispatchResult({
        runId: run.id,
        status: 'skipped_unavailable',
        sessionKind: 'workflow',
        workflowRunId: null,
        error: WORKFLOW_AUTOMATION_N8N_MIGRATION_REQUIRED_ERROR
      })
      return
    }
    if (
      !workflowRun ||
      (!run.workflowRunId && workflowRun.correlationId !== run.id) ||
      !matchesRetainedRun(workflowRun, workflowRunId, workflowRef.workflowId, workflowRef.version)
    ) {
      return
    }
    await markDispatchResult({
      runId: run.id,
      status: 'dispatched',
      sessionKind: 'workflow',
      workflowRunId,
      workspaceId: run.workspaceId,
      workspaceDisplayName: run.workspaceDisplayName ?? null,
      error: null
    })
    const terminal = isTerminalWorkflowRunStatus(workflowRun.status)
      ? workflowRun
      : await waitForWorkflowTerminal(workflowRunId, workflowRef.workflowId, workflowRef.version)
    if (!terminal) {
      return
    }
    const status = automationStatusForWorkflowRun(terminal.status)
    if (!status) {
      return
    }
    await markDispatchResult({
      runId: run.id,
      status,
      sessionKind: 'workflow',
      workflowRunId,
      workspaceId: run.workspaceId,
      workspaceDisplayName: run.workspaceDisplayName ?? null,
      error: workflowRunFailureMessage(terminal.status)
    })
  } catch {
    // Loss of the original reader is not an execution failure or permission to replay.
  }
}
