import type { Automation, AutomationRun } from '../../shared/automations-types'
import type { Store } from '../persistence'
import type { AutomationRunWriter } from './automation-run-writer'
import type { AutomationRunTargetResult } from './run-target-resolution'
import type { StudioAutomationActions } from './studio-automation-actions'
import { evaluateScheduledAutomation } from './scheduled-automation-evaluation'
import { recordUnevaluableAutomation } from './dispatch-refusal'

export async function evaluateAutomationSchedules(input: {
  store: Store
  runs: AutomationRunWriter
  studioActions: StudioAutomationActions | null
  resolveTarget: (automation: Automation) => AutomationRunTargetResult
  n8nDispatcherAvailable: boolean
  canDispatch: (automation: Automation) => boolean
  requestDispatch: (
    automation: Automation,
    run: AutomationRun,
    target: AutomationRunTargetResult
  ) => Promise<AutomationRun>
}): Promise<void> {
  const now = Date.now()
  for (const automation of input.store.listAutomations()) {
    if (
      !automation.enabled ||
      automation.nextRunAt > now ||
      (automation.trigger && automation.trigger.type !== 'schedule')
    ) {
      continue
    }
    // Isolated per record (#16303): an unreadable schedule throws out of the
    // occurrence math, and an uncaught throw here skipped every later due row.
    try {
      if (automation.action && automation.action.type !== 'prompt_agent') {
        input.store.assertAutomationOwnerFence({
          id: automation.id,
          operation: 'execute',
          expectedOwner: input.store.automationOwnerPrecondition(automation.id) ?? undefined
        })
        await input.studioActions?.evaluate(automation, now, input.runs)
        continue
      }
      await evaluateScheduledAutomation({
        store: input.store,
        automation,
        now,
        runs: input.runs,
        resolveTarget: input.resolveTarget,
        n8nDispatcherAvailable: input.n8nDispatcherAvailable,
        canDispatch: input.canDispatch(automation),
        requestDispatch: input.requestDispatch
      })
    } catch (error) {
      recordUnevaluableAutomation({ runs: input.runs, automation, error })
    }
  }
}
