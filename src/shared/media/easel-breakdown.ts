import { z } from 'zod'

const input = z
  .string()
  .trim()
  .min(1)
  .max(1024 * 1024)
export const easelBreakdownReadSchema = z
  .object({
    operation: z.literal('breakdown.prepare'),
    input,
    profile: z.string().min(1).max(180).optional()
  })
  .strict()
export const easelBreakdownWriteSchema = z
  .object({
    operation: z.literal('breakdown.saveIdea'),
    input,
    reportPath: z.string().min(1).max(4000)
  })
  .strict()
