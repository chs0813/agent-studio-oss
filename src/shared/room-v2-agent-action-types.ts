import { z } from 'zod'

const id = z.string().trim().min(1).max(200)
const fields = {
  roomId: id,
  grantId: id,
  idempotencyKey: id,
  seenSequence: z.number().int().nonnegative(),
  body: z.string().trim().min(1).max(12_000)
}

export const RoomV2AgentActionSchema = z.discriminatedUnion('action', [
  z
    .object({ ...fields, action: z.literal('a2a.send_message_to_agent'), targetAgentId: id })
    .strict(),
  z.object({ ...fields, action: z.literal('a2a.reply_to_message'), replyToMessageId: id }).strict()
])
export type RoomV2AgentAction = z.infer<typeof RoomV2AgentActionSchema>

/** Resolved by the main-process authenticated transport, never from action arguments. */
export type RoomV2AgentCaller = Readonly<{
  roomId: string
  agentId: string
  sessionRef: string
  provider?: string
  membershipEpoch: number
}>

export const RoomV2AgentExchangeSchema = z
  .object({
    phase: z.enum(['request', 'response']),
    requestId: id,
    grantId: id,
    grantVersion: id,
    requesterId: id,
    requesterEpoch: z.number().int().nonnegative(),
    responderId: id,
    responderEpoch: z.number().int().nonnegative()
  })
  .strict()
export type RoomV2AgentExchange = z.infer<typeof RoomV2AgentExchangeSchema>
