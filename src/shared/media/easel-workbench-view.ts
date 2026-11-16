import { z } from 'zod'

export const EASEL_CAPABILITY_SECTIONS = [
  'images',
  'profiles',
  'assets',
  'templates',
  'planning',
  'breakdown',
  'trends',
  'rss',
  'news',
  'production',
  'publication',
  'skills'
] as const
export const EaselWorkbenchViewSchema = z
  .object({
    type: z.literal('studio-easel-view'),
    section: z.enum(EASEL_CAPABILITY_SECTIONS),
    skillId: z
      .string()
      .regex(/^[a-z0-9-]+$/)
      .max(160)
      .optional()
  })
  .strict()
export type EaselCapabilitySection = (typeof EASEL_CAPABILITY_SECTIONS)[number]
