import { z } from 'zod'

const text = (max: number) => z.string().trim().min(1).max(max)

export const StudioListRoomsSchema = z.object({}).strict()

/** A Room an Agent opens for work it coordinates; members are named as in the org chart. */
export const StudioCreateRoomSchema = z
  .object({
    title: text(80),
    goal: text(1000).optional(),
    members: z.array(text(160)).min(1).max(20)
  })
  .strict()

/** A message into a Room the Agent belongs to; `@name` in it asks those members. */
export const StudioSendMessageSchema = z
  .object({
    roomId: text(160),
    text: text(8000)
  })
  .strict()

/** A private message to one Agent, of any system, through a Room only the two of them share. */
export const StudioDirectMessageSchema = z
  .object({
    to: text(160),
    text: text(8000)
  })
  .strict()
