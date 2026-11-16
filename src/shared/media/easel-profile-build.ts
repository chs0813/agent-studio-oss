import { z } from 'zod'

const text = z.string().max(1024 * 1024)
export const easelProfileBuildFormSchema = z
  .object({
    platforms: z.array(text).optional(),
    accountStage: text.optional(),
    links: z.record(z.string(), text).optional(),
    direction: text.optional(),
    reason: text.optional(),
    goal: text.optional(),
    formats: text.optional(),
    likes: text.optional(),
    tone: text.optional(),
    avoid: text.optional()
  })
  .strict()
