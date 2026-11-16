import type { Automation, AutomationRun } from '../../shared/automations-types'
import type { Store } from '../persistence'
import type { AutomationRunWriter } from './automation-run-writer'
import { describeScheduledRefusal } from './dispatch-refusal'
import type { AutomationRunTargetResult } from './run-target-resolution'

export async function evaluateScheduledAutomation(input: {
  store: Store
  automation: Automation
  now: number
  runs: AutomationRunWriter
  resolveTarget: (automation: Automation) => AutomationRunTargetResult
  canDispatch: boolean
  n8nDispatcherAvailable?: boolean
  requestDispatch: (
    automation: Automation,
    run: AutomationRun,
    target: AutomationRunTargetResult
  ) => Promise<AutomationRun>
}): Promise<void> {
  const { automation, now, runs, store } = input
  const scheduledFor = store.getLatestAutomationOccurrence(automation, now)
  if (scheduledFor === null) {
    store.advanceAutomationNextRun(automation.id, now)
    return
  }
  const graceMs = automation.missedRunGraceMinutes * 60 * 1000
  if (now - scheduledFor > graceMs) {
    const missed = runs.createRun(automation, scheduledFor)
    runs.updateRun({
      runId: missed.id,
      status: 'skipped_missed',
      workspaceId: automation.workspaceId,
      error: 'Orca was unavailable during the missed-run grace window.'
    })
    store.advanceAutomationNextRun(automation.id, now)
    return
  }
  const target = input.resolveTarget(automation)
  const refusal = describeScheduledRefusal({
    target,
    canDispatch: input.canDispatch,
    workflowRef: automation.workflowRef,
    n8nDispatcherAvailable: input.n8nDispatcherAvailable
  })
  if (refusal && runs.repeatSkip(automation.id, refusal, scheduledFor)) {
    store.advanceAutomationNextRun(automation.id, now)
    return
  }
  await input.requestDispatch(automation, runs.createRun(automation, scheduledFor), target)
  store.advanceAutomationNextRun(automation.id, now)
}
