import { z } from 'zod'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import { compileCodexInput } from './native-session-attachment-codec'

/** Current official turn/steer contract; a lost acknowledgment is never treated as not sent. */
export async function appendCodexTurn(
  binding: NativeSessionBinding,
  text: string,
  input: { expectedTurnId?: string; clientRequestId: string },
  owner: {
    activeTurnId(): string | undefined
    request(method: string, params: Record<string, unknown>): Promise<unknown>
  }
) {
  if (!input.expectedTurnId || owner.activeTurnId() !== input.expectedTurnId) {
    return false
  }
  const response = await owner.request('turn/steer', {
    threadId: binding.sessionId,
    expectedTurnId: input.expectedTurnId,
    clientUserMessageId: input.clientRequestId,
    input: compileCodexInput(text)
  })
  const result = z.object({ turnId: z.string() }).safeParse(response)
  if (!result.success || result.data.turnId !== input.expectedTurnId) {
    throw new Error('native_session_append_unverifiable')
  }
  return true
}
