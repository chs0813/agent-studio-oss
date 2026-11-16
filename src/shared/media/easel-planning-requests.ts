import { z } from 'zod'

const id = z.string().min(1).max(128)
const text = z.string().max(16000)
const offset = z.number().int().nonnegative().default(0)
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
const scheduleFields = {
  title: text,
  date,
  platform: z.string().max(200).default(''),
  time: z.string().max(20).default(''),
  status: z.string().max(40).default('idea'),
  note: z
    .string()
    .max(1024 * 1024)
    .default(''),
  kind: z.string().max(40).default('content'),
  url: z.string().max(4000).default(''),
  source: z.string().max(40).default('manual'),
  event_type: z.string().max(200).default(''),
  end_date: z.union([date, z.literal('')]).default('')
}
const ideaFields = {
  title: text,
  note: z
    .string()
    .max(1024 * 1024)
    .default(''),
  source: z.string().max(4000).default(''),
  status: z.string().max(40).default('pending')
}

export const easelPlanningReadSchemas = [
  z
    .object({
      operation: z.literal('schedule.list'),
      itemKind: z.enum(['content', 'event']).optional(),
      platform: z.string().max(200).optional(),
      status: z.string().max(40).optional(),
      since: date.optional(),
      until: date.optional(),
      offset
    })
    .strict(),
  z.object({ operation: z.literal('schedule.get'), id }).strict(),
  z
    .object({
      operation: z.literal('schedule.context'),
      days: z.number().int().default(14),
      gap: z.number().int().min(1).max(365).default(7)
    })
    .strict(),
  z
    .object({ operation: z.literal('ideas.list'), status: z.string().max(40).optional(), offset })
    .strict(),
  z.object({ operation: z.literal('ideas.get'), id }).strict(),
  z
    .object({
      operation: z.literal('ideas.prepare'),
      id,
      profile: z.string().min(1).max(180).optional()
    })
    .strict(),
  z
    .object({
      operation: z.literal('schedule.checks'),
      filterCategory: z.enum(['schedule', 'ideas']).optional(),
      offset
    })
    .strict(),
  z
    .object({
      operation: z.literal('ideas.checks'),
      filterCategory: z.enum(['schedule', 'ideas']).optional(),
      offset
    })
    .strict()
] as const

export const easelPlanningWriteSchemas = [
  z.object({ operation: z.literal('schedule.create'), ...scheduleFields }).strict(),
  z.object({ operation: z.literal('schedule.update'), id, ...scheduleFields }).strict(),
  z.object({ operation: z.literal('schedule.delete'), id }).strict(),
  z.object({ operation: z.literal('ideas.create'), ...ideaFields }).strict(),
  z.object({ operation: z.literal('ideas.update'), id, ...ideaFields }).strict(),
  z.object({ operation: z.literal('ideas.delete'), id }).strict(),
  z.object({ operation: z.literal('schedule.check'), id }).strict(),
  z.object({ operation: z.literal('ideas.check'), id }).strict()
] as const
