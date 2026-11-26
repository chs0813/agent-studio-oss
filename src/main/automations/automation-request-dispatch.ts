import type { Store } from '../persistence'
import type { AutomationRun } from '../../shared/automations-types'
import type { N8nWorkflowAutomationRuntime } from './n8n-workflow-automation-runtime'
import type { NativeAutomationRuntime } from './native-automation-runtime'
import type { AutomationRunTargetResult } from './run-target-resolution'
import { dispatchTerminalAutomation } from './terminal-automation-dispatch'
import { dispatchWorkflowAutomation } from './workflow-automation-lifecycle'

type TerminalDispatchInput = Parameters<typeof dispatchTerminalAutomation>[0]

export type AutomationDispatchRoute = Omit<TerminalDispatchInput, 'target'> & {
  target: AutomationRunTargetResult
  store: Pick<Store, 'listAutomationRuns'>
  n8nDispatcher: N8nWorkflowAutomationRuntime | null
  nativeDispatcher: NativeAutomationRuntime | null
}

/** Sends one run to whichever owner can carry it: a workflow, a native agent, or a terminal. */
export async function requestAutomationDispatch(
  input: AutomationDispatchRoute
): Promise<AutomationRun> {
  const { automation, run, target, runs } = input
  if (!target.ok) {
    return runs.updateRun({
      runId: run.id,
      status: 'skipped_unavailable',
      workspaceId: automation.workspaceId,
      error: target.error
    })
  }
  // Workflow definitions are owned by the Workflow execution authority.
  // Never fall back to a terminal prompt and silently bypass the referenced
  // published version when an interactive renderer is unavailable.
  const workflowRun = await dispatchWorkflowAutomation({
    automation,
    run,
    store: input.store,
    runs,
    n8nDispatcher: input.n8nDispatcher,
    runPrecheck: input.runPrecheck
  })
  if (workflowRun) {
    return workflowRun
  }
  if (run.nativeTarget) {
    if (input.nativeDispatcher) {
      return input.nativeDispatcher.dispatch(run)
    }
    return runs.updateRun({
      runId: run.id,
      status: 'skipped_unavailable',
      error: 'automation_native_owner_unavailable'
    })
  }
  return dispatchTerminalAutomation({ ...input, target })
}
