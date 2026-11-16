import { z } from 'zod'

/**
 * Studio's own archive of conversations, shared by every agent system's private chats. A key names
 * one conversation row (`agent:<id>`) or one native session (`<system>:<sessionId>`); Rooms keep
 * their archive in their own status. The native system's archive is a separate, best-effort copy.
 */
export const ConversationArchiveUpdateSchema = z.object({
  keys: z.array(z.string().min(1).max(512)).min(1).max(500),
  archived: z.boolean()
})

export type ConversationArchiveUpdate = z.infer<typeof ConversationArchiveUpdateSchema>

export const ConversationDeleteRequestSchema = z.object({
  keys: z.array(z.string().min(1).max(512)).min(1).max(500)
})

export type ConversationDeleteRequest = z.infer<typeof ConversationDeleteRequestSchema>

/** Delete is reserved: the contract exists so callers can be written, but nothing is removed yet. */
export type ConversationDeleteResult = { ok: false; reason: 'unsupported' }
