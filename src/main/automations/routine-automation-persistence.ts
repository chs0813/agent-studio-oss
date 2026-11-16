import type { Automation } from '../../shared/automations-types'
import type { StudioDirectoryGovernance } from '../../shared/managed-agent-directory-types'
import type { StudioRoutine } from '../../shared/studio-routine'
import { nextAutomationOccurrenceAfter } from '../../shared/automation-schedule-occurrences'
import {
  createAutomation,
  updateAutomation,
  deleteAutomation,
  type AutomationDefinitionOperations
} from '../persistence/scheduling-automations/automation-definition-operations'

export const ROUTINE_ACCEPTANCE =
  '用 studio_deliver_ticket 汇报这次做了什么、结果在哪里、有什么需要别人跟进。'

export function routineProjection(automation: Automation): StudioRoutine | null {
  const action = automation.action
  if (action?.type !== 'open_ticket' || !action.routine) {
    return null
  }
  return {
    ...action.routine,
    title: action.title,
    goal: action.goal,
    schedule: automation.rrule,
    enabled: automation.enabled,
    timezone: automation.timezone
  }
}

/** Organization routines are a projection; the original automation store is authoritative. */
export function projectRoutineAutomations(
  directory: StudioDirectoryGovernance,
  automations: readonly Automation[]
): StudioDirectoryGovernance {
  return {
    ...directory,
    organizationUnits: directory.organizationUnits?.map((unit) => ({
      ...unit,
      routines: automations.flatMap((automation) => {
        const action = automation.action
        const routine = routineProjection(automation)
        return routine &&
          action?.type === 'open_ticket' &&
          action.target.kind === 'department' &&
          action.target.unitId === unit.id
          ? [routine]
          : []
      })
    }))
  }
}

/** Called inside the directory CAS/flush transaction, including legacy-data migration. */
export function writeRoutineAutomations(
  operations: AutomationDefinitionOperations,
  directory: StudioDirectoryGovernance
): StudioDirectoryGovernance {
  const retained = new Set<string>()
  for (const unit of directory.organizationUnits ?? []) {
    for (const routine of unit.routines ?? []) {
      const creationKey = `studio-routine:${unit.id}:${routine.id}`
      const current = operations.state.automations?.find(
        (entry) => entry.creationKey === creationKey
      )
      const action = {
        type: 'open_ticket' as const,
        target: { kind: 'department' as const, unitId: unit.id },
        title: routine.title,
        goal: routine.goal,
        acceptance: ROUTINE_ACCEPTANCE,
        routine: { id: routine.id, review: routine.review, createdAt: routine.createdAt }
      }
      const common = { action, name: routine.title, prompt: routine.goal, enabled: routine.enabled }
      const saved = current
        ? updateAutomation(operations, current.id, {
            ...common,
            ...(routine.timezone && routine.timezone !== current.timezone
              ? { timezone: routine.timezone }
              : {}),
            ...(current.rrule !== routine.schedule ? { rrule: routine.schedule } : {})
          })
        : createAutomation(operations, {
            ...common,
            creationKey,
            projectId: '',
            workspaceMode: 'existing',
            timezone: routine.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
            rrule: routine.schedule,
            dtstart: routine.createdAt
          })
      if (!current) {
        operations.state.automations = operations.state.automations.map((entry) =>
          entry.id === saved.id
            ? {
                ...entry,
                nextRunAt: nextAutomationOccurrenceAfter(
                  entry.rrule,
                  entry.dtstart,
                  entry.dtstart,
                  entry.timezone
                )
              }
            : entry
        )
      }
      retained.add(saved.id)
    }
  }
  for (const automation of operations.state.automations ?? []) {
    if (routineProjection(automation) && !retained.has(automation.id)) {
      deleteAutomation(operations, automation.id)
    }
  }
  return {
    ...directory,
    organizationUnits: directory.organizationUnits?.map(({ routines: _routines, ...unit }) => unit)
  }
}
