import type {
  Automation,
  AutomationRun,
  AutomationDispatchResult,
  AutomationPrecheckResult,
  AutomationDispatchRequest
} from '../../shared/automations-types'
import type { AutomationRendererChannel } from './service'
import type { AutomationRunWriter } from './automation-run-writer'
import type { HeadlessAutomationDispatcher } from './headless-dispatch'
import type { AutomationRunTargetResult } from './run-target-resolution'
import { runHeadlessAutomationDispatch } from './headless-dispatch-runner'
import { isAutomationRendererDispatchAvailable } from './automation-dispatch-availability'
import { createAutomationDispatchToken } from './dispatch-tokens'
import { sendRendererDispatch, NO_DISPATCH_HOST } from './dispatch-refusal'

/** Retained provider definitions use their original transport until explicitly mapped to a directory Agent. */
export async function dispatchTerminalAutomation(input: {
  automation: Automation
  run: AutomationRun
  target: Extract<AutomationRunTargetResult, { ok: true }>
  runs: AutomationRunWriter
  webContents: AutomationRendererChannel | null
  rendererReady: boolean
  headlessDispatcher: HeadlessAutomationDispatcher | null
  runPrecheck: () => Promise<AutomationPrecheckResult | null>
  markDispatchResult: (result: AutomationDispatchResult) => Promise<AutomationRun>
  watchRun: (run: AutomationRun) => void
}): Promise<AutomationRun> {
  const { automation, run, target, runs } = input
  const rendererDispatchAvailable = isAutomationRendererDispatchAvailable(
    input.webContents,
    input.rendererReady
  )
  if (!rendererDispatchAvailable) {
    if (input.headlessDispatcher) {
      return await runHeadlessAutomationDispatch({
        automation,
        run,
        target,
        dispatcher: input.headlessDispatcher,
        runs: runs,
        runPrecheck: () => input.runPrecheck(),
        markDispatchResult: (result) => input.markDispatchResult(result),
        watchRun: (dispatched) => input.watchRun(dispatched)
      })
    }
    return runs.updateRun({
      runId: run.id,
      status: 'skipped_unavailable',
      workspaceId: automation.workspaceId,
      error: NO_DISPATCH_HOST
    })
  }
  const updated = runs.updateRun({
    runId: run.id,
    status: 'dispatching',
    workspaceId: automation.workspaceId,
    error: null
  })
  const payload: AutomationDispatchRequest = {
    automation,
    run: updated,
    dispatchToken: createAutomationDispatchToken(automation.id, updated.id)
  }
  return sendRendererDispatch(input.webContents, payload, runs, updated)
}
