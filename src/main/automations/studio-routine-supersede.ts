import type { Automation } from '../../shared/automations-types'
import type { StudioTicket } from '../../shared/studio-ticket'
import type { AutomationRunWriter } from './automation-run-writer'

/** How late a scheduled routine may still open; anything later waits for the next occurrence. */
export const STUDIO_ROUTINE_CATCH_UP_MS = 2 * 60 * 60_000

/** The routine's latest ticket by scheduled occurrence. */
export function latestRoutineTicket(
  tickets: readonly StudioTicket[],
  unitId: string | null,
  routineId: string
): StudioTicket | null {
  return tickets
    .filter((ticket) => ticket.routine?.unitId === unitId && ticket.routine.routineId === routineId)
    .reduce<StudioTicket | null>(
      (latest, ticket) =>
        !latest || (ticket.routine?.scheduledFor ?? 0) > (latest.routine?.scheduledFor ?? 0)
          ? ticket
          : latest,
      null
    )
}

/**
 * A routine missed while Studio was closed waits for its next occurrence instead of waking a
 * department at startup (2026-11-09 startup cost review). Returns whether it was skipped.
 */
export function skipMissedRoutine(
  automation: Automation,
  scheduledFor: number,
  now: number,
  runs: AutomationRunWriter
): boolean {
  if (now - scheduledFor <= STUDIO_ROUTINE_CATCH_UP_MS) {
    return false
  }
  const missed = runs.createRun(automation, scheduledFor, 'scheduled')
  runs.updateRun({
    runId: missed.id,
    status: 'skipped_missed',
    workspaceId: automation.workspaceId,
    error: 'studio_routine_missed_while_closed'
  })
  return true
}

/** A routine run open this long without a report never reached its lead. */
const STALE_ROUTINE_MS = 24 * 60 * 60 * 1000

/**
 * Closes a routine run that stayed open without a report for a day (no quota, no seat), so it does
 * not stop every later run. Returns whether the run was closed.
 */
export function supersedeUndeliveredRoutine(
  tickets: { supersedeRoutine?: (ticketId: string, note: string) => boolean | void },
  ticket: StudioTicket,
  now: number
): boolean {
  if (
    !tickets.supersedeRoutine ||
    (ticket.status !== 'open' && ticket.status !== 'waiting') ||
    ticket.report ||
    !(now - Date.parse(ticket.updatedAt) >= STALE_ROUTINE_MS)
  ) {
    return false
  }
  return (
    tickets.supersedeRoutine(
      ticket.ticketId,
      '这次例行任务一天内没有交付，已由下一次例行任务取代。'
    ) !== false
  )
}
