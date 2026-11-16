import { z } from 'zod'
import { RoomV2ActorSchema } from './room-v2-types'

export const RoomBriefSchema = z
  .object({
    id: z.string(),
    roomId: z.string(),
    summary: z.string(),
    coveredThroughSequence: z.number().int().nonnegative(),
    origin: z.enum(['machine', 'human']),
    parentId: z.string().nullable(),
    author: RoomV2ActorSchema,
    model: z.string().nullable(),
    inputTokens: z.number().nonnegative().nullable(),
    outputTokens: z.number().nonnegative().nullable(),
    createdAt: z.string()
  })
  .strict()
export type RoomBrief = z.infer<typeof RoomBriefSchema>
export type RoomBriefGeneration = {
  summary: string
  model: string
  inputTokens: number
  outputTokens: number
}
