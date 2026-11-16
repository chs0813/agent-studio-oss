import { z } from 'zod'
import { isValidAutomationSchedule } from './automation-schedule-parsing'

/** auto: a delivered run is accepted at once. manual: it waits for the operator in 工单. */
export const RoutineReviewSchema = z.enum(['auto', 'manual'])
export type RoutineReview = z.infer<typeof RoutineReviewSchema>

/**
 * Work a department does on a schedule, such as weekly opportunity scouting. Each run opens a
 * routine ticket for the department's lead in its Room; the next run waits until that one is
 * accepted. The schedule uses the same cron or RRULE forms as 自动化.
 */
export const StudioRoutineSchema = z
  .object({
    id: z.string().min(1).max(160),
    title: z.string().trim().min(1).max(200),
    goal: z.string().trim().min(1).max(4000),
    schedule: z.string().trim().min(1).max(200).refine(isValidAutomationSchedule),
    review: RoutineReviewSchema,
    enabled: z.boolean(),
    timezone: z
      .string()
      .trim()
      .min(1)
      .max(100)
      .refine((zone) => {
        try {
          new Intl.DateTimeFormat('en', { timeZone: zone })
          return true
        } catch {
          return false
        }
      })
      .optional(),
    /** When the routine was set up; the first run is the first occurrence after it. */
    createdAt: z.number().int().nonnegative()
  })
  .strict()
export type StudioRoutine = z.infer<typeof StudioRoutineSchema>

/** What a routine ticket records about the run that opened it. */
export const RoutineRunSchema = z
  .object({
    unitId: z.string().min(1).max(160),
    routineId: z.string().min(1).max(160),
    review: RoutineReviewSchema,
    scheduledFor: z.number().int().nonnegative()
  })
  .strict()
export type RoutineRun = z.infer<typeof RoutineRunSchema>

/** A weekly cron at the given weekday (0 Sunday … 6 Saturday) and local time. */
export function weeklySchedule(dayOfWeek: number, hour: number, minute = 0): string {
  return `${minute} ${hour} * * ${dayOfWeek}`
}
