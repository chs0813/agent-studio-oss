import type {
  Automation,
  AutomationDispatchResult,
  AutomationRun
} from '../../shared/automations-types'
import { isFinalAutomationRunStatus } from '../../shared/automations-types'
import type { WorkflowRunRecord } from '../../shared/agent-studio/workflow-types'
import {
  automationStatusForWorkflowRun,
  getAutomationWorkflowRunId,
  WORKFLOW_AUTOMATION_WINDOW_UNAVAILABLE_ERROR,
  workflowRunFailureMessage
} from '../../shared/automation-workflow-run'

/** Cross-call in-flight dedupe. Keyed on a stable owner identity, never on a
 *  per-call wrapper object: a fresh wrapper would silently drop the mutex and
 *  let two overlapping passes write the same terminal state twice. */
const inFlightByOwner = new WeakMap<object, Set<string>>()

type WorkflowRunReconciliationSource = {
  owner: object
  listAutomationRuns: () => AutomationRun[]
  getWorkflowRuns: () => WorkflowRunRecord[]
}

type AutomationRunUpdater = {
  updateRun: (result: AutomationDispatchResult) => AutomationRun
}

export function markWorkflowAutomationUnavailable(
  runs: AutomationRunUpdater,
  automation: Automation,
  run: AutomationRun,
  error = WORKFLOW_AUTOMATION_WINDOW_UNAVAILABLE_ERROR
): AutomationRun {
  return runs.updateRun({
    runId: run.id,
    status: 'skipped_unavailable',
    workspaceId: automation.workspaceId,
    error
  })
}

/** Reconciles persisted Workflow terminal state into the trigger's history row after restart. */
export async function reconcileAutomationWorkflowRuns(
  source: WorkflowRunReconciliationSource,
  markDispatchResult: (result: AutomationDispatchResult) => Promise<AutomationRun>
): Promise<void> {
  const owner = source.owner
  let inFlight = inFlightByOwner.get(owner)
  if (!inFlight) {
    inFlight = new Set<string>()
    inFlightByOwner.set(owner, inFlight)
  }
  const workflowRuns = source.getWorkflowRuns()
  if (workflowRuns.length === 0) {
    return
  }
  const updates: Promise<AutomationRun>[] = []
  for (const run of source.listAutomationRuns()) {
    if (isFinalAutomationRunStatus(run.status) || run.n8nExecution) {
      continue
    }
    const unlinked = !run.workflowRunId
    if (
      unlinked &&
      (run.sessionKind !== 'workflow' || !['dispatching', 'dispatched'].includes(run.status))
    ) {
      continue
    }
    const workflowRunId = run.workflowRunId ?? getAutomationWorkflowRunId(run.automationId, run.id)
    const workflowRun = workflowRuns.find(
      (candidate) =>
        candidate.workflowRunId === workflowRunId &&
        (!unlinked || candidate.correlationId === run.id)
    )
    if (!workflowRun) {
      continue
    }
    const status =
      automationStatusForWorkflowRun(workflowRun.status) ?? (unlinked ? 'dispatched' : null)
    if (!status || inFlight.has(run.id)) {
      continue
    }
    inFlight.add(run.id)
    updates.push(
      markDispatchResult({
        runId: run.id,
        status,
        sessionKind: 'workflow',
        workflowRunId,
        error: workflowRunFailureMessage(workflowRun.status)
      }).finally(() => {
        inFlight.delete(run.id)
      })
    )
  }
  await Promise.all(updates)
}
