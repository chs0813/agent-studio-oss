import { z } from 'zod'

const date = z.iso.date()
const text = z.string().max(16000)
export const easelCalendarUpcomingRequest = z
  .object({
    operation: z.literal('schedule.upcoming'),
    days: z.number().int().min(1).max(365).default(14),
    itemKind: z.enum(['content', 'event']).optional()
  })
  .strict()
export const easelCalendarSeedRequest = z
  .object({
    operation: z.literal('schedule.seedHolidays'),
    year: z.number().int().min(1900).max(2100)
  })
  .strict()
export const easelCalendarImportRequest = z
  .object({
    operation: z.literal('schedule.importEvents'),
    events: z
      .array(
        z
          .object({
            title: text.trim().min(1),
            date,
            end_date: z.union([date, z.literal('')]).optional(),
            platform: text.optional(),
            time: text.optional(),
            note: text.optional(),
            event_type: text.optional()
          })
          .strict()
      )
      .min(1)
      .max(1000)
  })
  .strict()
export const easelCalendarRecordPublishRequest = z
  .object({
    operation: z.literal('schedule.recordPublish'),
    platform: text.trim().min(1),
    title: text.trim().min(1),
    sourceDescription: text.trim().min(1),
    url: text.optional(),
    type: text.optional(),
    tags: text.optional(),
    note: text.optional(),
    source: z.enum(['manual', 'publish-page', 'chat', 'scheduler']).default('chat'),
    forwardLog: z.boolean().default(true)
  })
  .strict()
export const easelCalendarUpdateResult = z
  .object({
    kind: z.literal('calendar_update'),
    operation: z.enum(['schedule.seedHolidays', 'schedule.importEvents', 'schedule.recordPublish']),
    result: z.record(z.string(), z.unknown())
  })
  .strict()
