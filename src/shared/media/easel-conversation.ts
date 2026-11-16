import { z } from 'zod'

const assetId = z.string().regex(/^[a-f0-9]{32}$/)
const sessionId = z
  .string()
  .min(1)
  .max(1024 * 1024)
const storageKey = z.enum(['easel_sessions', 'easel-sessions', 'postcraft_sessions'])
export const easelConversationReadSchemas = [
  z.object({ operation: z.literal('chat.sessions'), assetId }).strict(),
  z
    .object({
      operation: z.literal('chat.prepare'),
      assetId: assetId.nullable(),
      sessionId: sessionId.nullable(),
      storageKey: storageKey.nullable(),
      text: z
        .string()
        .min(1)
        .max(1024 * 1024)
    })
    .strict()
    .refine(
      (value) =>
        (value.assetId === null) === (value.sessionId === null) &&
        (value.assetId === null) === (value.storageKey === null),
      'Choose archive and original session, or neither'
    )
] as const

const session = z
  .object({
    id: sessionId,
    storageKey,
    title: z.string(),
    messageCount: z.number().int().nonnegative(),
    archived: z.boolean(),
    created: z.number()
  })
  .strict()
export const easelConversationResultSchemas = [
  z
    .object({ kind: z.literal('conversation_sessions'), assetId, sessions: z.array(session) })
    .strict(),
  z
    .object({
      kind: z.literal('conversation_task'),
      prompt: z
        .string()
        .min(1)
        .max(1024 * 1024),
      workspacePath: z.string(),
      source: z
        .object({
          assetId,
          sessionId,
          storageKey,
          title: z.string(),
          path: z.string(),
          sha256: z.string().regex(/^sha256:[a-f0-9]{64}$/)
        })
        .strict()
        .nullable()
    })
    .strict()
] as const
