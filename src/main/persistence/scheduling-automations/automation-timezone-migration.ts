import type { PersistedState } from '../../../shared/persisted-state-types'
import {
  latestAutomationOccurrenceAtOrBefore,
  nextAutomationOccurrenceAfter
} from '../../../shared/automation-schedule-occurrences'

export function migrateAutomationTimezones(
  state: Pick<PersistedState, 'automations' | 'automationRuns'>
): { automations: PersistedState['automations']; changed: boolean } {
  const processed = new Map<string, number>()
  for (const run of state.automationRuns) {
    if (run.trigger === 'scheduled') {
      processed.set(
        run.automationId,
        Math.max(processed.get(run.automationId) ?? -Infinity, run.scheduledFor)
      )
    }
  }
  let changed = false
  const automations = state.automations.map((automation) => {
    if (!automation.timezone || (automation.trigger && automation.trigger.type !== 'schedule')) {
      return automation
    }
    try {
      const valid = latestAutomationOccurrenceAtOrBefore(
        automation.rrule,
        automation.dtstart,
        automation.nextRunAt,
        automation.timezone
      )
      if (valid === automation.nextRunAt) {
        return automation
      }
      const anchor = Math.max(automation.createdAt, processed.get(automation.id) ?? -Infinity)
      const nextRunAt = nextAutomationOccurrenceAfter(
        automation.rrule,
        automation.dtstart,
        anchor,
        automation.timezone
      )
      changed = true
      return { ...automation, nextRunAt }
    } catch {
      // Preserve the invalid configuration for the original per-record execution error path.
      console.warn(
        '[persistence] Automation schedule/timezone could not be aligned:',
        automation.id
      )
      return automation
    }
  })
  return { automations: changed ? automations : state.automations, changed }
}
