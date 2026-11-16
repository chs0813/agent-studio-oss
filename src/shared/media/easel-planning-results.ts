import { z } from 'zod'

const id = z.string().min(1).max(128)
const fields = {
  id,
  title: z.string(),
  note: z.string().default(''),
  source: z.string().default(''),
  status: z.string()
}
export const easelScheduleItemSchema = z
  .object({
    ...fields,
    status: z.string().default('idea'),
    date: z.string(),
    platform: z.string().default(''),
    time: z.string().default(''),
    kind: z.string().default('content'),
    url: z.string().default(''),
    event_type: z.string().default(''),
    end_date: z.string().default('')
  })
  .passthrough()
export const easelIdeaSchema = z
  .object({ ...fields, status: z.string().default('pending'), created: z.number().default(0) })
  .passthrough()
const item = z.union([easelScheduleItemSchema, easelIdeaSchema])
const category = z.enum(['schedule', 'ideas'])
const paging = {
  total: z.number().int().nonnegative(),
  nextOffset: z.number().int().nonnegative().nullable()
}

export const easelPlanningResultSchemas = [
  z
    .object({ kind: z.literal('planning_items'), category, items: z.array(item), ...paging })
    .strict(),
  z.object({ kind: z.literal('planning_item'), category, entry: item }).strict(),
  z.object({ kind: z.literal('planning_deleted'), category, id }).strict(),
  z
    .object({
      kind: z.literal('planning_task'),
      id,
      profile: z.string().nullable(),
      prompt: z.string()
    })
    .strict(),
  z
    .object({
      kind: z.literal('planning_context'),
      summary: z
        .object({
          today: z.string(),
          window_days: z.number(),
          published_recent: z.number(),
          per_platform: z.array(
            z.object({
              platform: z.string(),
              recent_count: z.number(),
              last_date: z.string().nullable(),
              days_since_last: z.number().nullable()
            })
          ),
          upcoming_schedules: z.array(easelScheduleItemSchema),
          upcoming_events: z.array(easelScheduleItemSchema),
          suggestions: z.array(z.string())
        })
        .strict(),
      ideas: z.object({ items: z.array(easelIdeaSchema), ...paging }).strict()
    })
    .strict(),
  z
    .object({
      kind: z.literal('publish_check'),
      category,
      entryId: id,
      title: z.string(),
      verdict: z.enum(['ok', 'attention']),
      items: z.array(z.object({ key: z.string(), ok: z.boolean(), detail: z.string() }).strict()),
      created: z.number()
    })
    .strict(),
  z
    .object({
      kind: z.literal('publish_checks'),
      category,
      items: z.array(
        z
          .object({
            id,
            category,
            entryId: id,
            title: z.string(),
            verdict: z.enum(['ok', 'attention']),
            items: z.array(
              z.object({ key: z.string(), ok: z.boolean(), detail: z.string() }).strict()
            ),
            created: z.number()
          })
          .strict()
      ),
      ...paging
    })
    .strict()
] as const
