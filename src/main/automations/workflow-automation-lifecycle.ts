import {
  isFinalAutomationRunStatus,
  type Automation,
  type AutomationDispatchResult,
  type AutomationPrecheckResult,
  type AutomationRun
} from '../../shared/automations-types'
import {
  WORKFLOW_AUTOMATION_N8N_MIGRATION_REQUIRED_ERROR,
  WORKFLOW_AUTOMATION_N8N_UNAVAILABLE_ERROR,
  WORKFLOW_AUTOMATION_CONCURRENCY_LIMIT_ERROR
} from '../../shared/automation-workflow-run'
import { isN8nAutomationWorkflowRef } from '../../shared/automation-workflow-ref'
import type { WorkflowRunRecord } from '../../shared/agent-studio/workflow-types'
import type { Store } from '../persistence'
import type { AutomationRunWriter } from './automation-run-writer'
import {
  markWorkflowAutomationUnavailable,
  reconcileAutomationWorkflowRuns
} from './workflow-run-reconciliation'
import type { N8nWorkflowAutomationRuntime } from './n8n-workflow-automation-runtime'

/** New business runs use n8n; retained native runs are reconciled through their original reader. */
export async function dispatchWorkflowAutomation(input: {
  automation: Automation
  run: AutomationRun
  store: Pick<Store, 'listAutomationRuns'>
  runs: AutomationRunWriter
  n8nDispatcher?: N8nWorkflowAutomationRuntime | null
  runPrecheck: () => Promise<AutomationPrecheckResult | null>
}): Promise<AutomationRun | null> {
  const { automation, run, runs } = input
  if (!automation.workflowRef) {
    return null
  }
  if (!isN8nAutomationWorkflowRef(automation.workflowRef)) {
    return runs.updateRun({
      runId: run.id,
      status: 'skipped_unavailable',
      workspaceId: automation.workspaceId,
      error: WORKFLOW_AUTOMATION_N8N_MIGRATION_REQUIRED_ERROR
    })
  }
  if (hasActiveWorkflowAutomationRun(input.store, automation.id, run.id)) {
    return runs.updateRun({
      runId: run.id,
      status: 'skipped_unavailable',
      workspaceId: automation.workspaceId,
      error: WORKFLOW_AUTOMATION_CONCURRENCY_LIMIT_ERROR
    })
  }
  return input.n8nDispatcher
    ? input.n8nDispatcher.dispatch({ automation, run, runs, runPrecheck: input.runPrecheck })
    : markWorkflowAutomationUnavailable(
        runs,
        automation,
        run,
        WORKFLOW_AUTOMATION_N8N_UNAVAILABLE_ERROR
      )
}

export function hasActiveWorkflowAutomationRun(
  store: Pick<Store, 'listAutomationRuns'>,
  automationId: string,
  currentRunId: string
): boolean {
  return store
    .listAutomationRuns(automationId)
    .some(
      (candidate) =>
        candidate.id !== currentRunId &&
        candidate.sessionKind === 'workflow' &&
        !isFinalAutomationRunStatus(candidate.status)
    )
}

export function reconcileWorkflowAutomationRuns(
  /** Stable per-process identity for cross-call in-flight dedupe. */
  owner: object,
  store: Store,
  workflowRunReader: (() => WorkflowRunRecord[]) | null,
  markDispatchResult: (result: AutomationDispatchResult) => Promise<AutomationRun>
): Promise<void> {
  return reconcileAutomationWorkflowRuns(
    {
      owner,
      listAutomationRuns: () => store.listAutomationRuns(),
      getWorkflowRuns: workflowRunReader ?? (() => store.getWorkflowRuns())
    },
    markDispatchResult
  )
}
