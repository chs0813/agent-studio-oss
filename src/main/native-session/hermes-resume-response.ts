import { z } from 'zod'
import type { NativeChatMessage } from '../../shared/native-chat-types'

export type HermesResumedSession = { runtimeSessionId: string; messages: NativeChatMessage[] }

const resumeResponse = z.object({
  session_id: z.string().min(1),
  messages: z.array(z.unknown()).optional(),
  open_requests: z.array(z.unknown()).optional(),
  info: z.object({ model: z.unknown().optional(), yolo: z.boolean().optional() }).optional()
})

export function parseHermesResumeResponse(value: unknown) {
  const parsed = resumeResponse.safeParse(value)
  if (!parsed.success) {
    throw new Error('Hermes session.resume returned an invalid session response')
  }
  const result = parsed.data
  return {
    runtimeSessionId: result.session_id,
    yolo: result.info?.yolo,
    messages: result.messages,
    openRequests: result.open_requests ?? [],
    model: typeof result.info?.model === 'string' ? result.info.model.trim() : null
  }
}

export function parseHermesCreateResponse(value: unknown) {
  return z
    .object({
      session_id: z.string().optional(),
      stored_session_id: z.string().optional(),
      messages: z.array(z.unknown()).optional()
    })
    .passthrough()
    .parse(value)
}
