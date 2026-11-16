import { z } from 'zod'

const id = z.string().min(1).max(240)
/** Written only by the original dispatch owner, never by model or renderer input. */
export const NativeSessionRequestOriginSchema = z
  .object({
    owner: z.enum(['native_chat_queue', 'room_delivery']),
    requestId: id,
    attemptId: id
  })
  .strict()
export type NativeSessionRequestOrigin = Readonly<z.infer<typeof NativeSessionRequestOriginSchema>>
