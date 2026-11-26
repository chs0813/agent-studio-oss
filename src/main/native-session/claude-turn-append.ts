import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import type { NativeSessionRequestOrigin } from '../../shared/native-session-request-origin'
import { serializeClaudeStreamJsonInput } from './native-session-attachment-codec'

type AppendableTurn = {
  turnId: string
  providerTurnId?: string
  aborted: boolean
  requestOrigin?: NativeSessionRequestOrigin
  child: {
    stdin: {
      writable: boolean
      writableEnded: boolean
      destroyed: boolean
      write(chunk: string, callback: (error?: Error | null) => void): boolean
    } | null
  }
}

/**
 * Claude reads stream-json user messages from stdin for as long as its turn process runs, and a
 * message written mid-turn is taken in at the next model step of that same turn (probed
 * 2026-11-19: one result, the supplement honored). Studio closes stdin at the turn's own result,
 * so a write after that is refused here and the message simply waits for the next turn.
 */
export function appendClaudeTurn(
  turn: AppendableTurn | undefined,
  binding: NativeSessionBinding,
  text: string,
  input: { expectedTurnId?: string; expectedAttemptId?: string }
): Promise<boolean> {
  const stdin = turn?.child.stdin
  const sameTurn =
    !!turn &&
    (input.expectedTurnId
      ? input.expectedTurnId === turn.turnId || input.expectedTurnId === turn.providerTurnId
      : !!input.expectedAttemptId && turn.requestOrigin?.attemptId === input.expectedAttemptId)
  if (
    binding.agent !== 'claude' ||
    !turn ||
    turn.aborted ||
    !sameTurn ||
    !stdin ||
    stdin.destroyed ||
    stdin.writableEnded ||
    !stdin.writable
  ) {
    return Promise.resolve(false)
  }
  const line = `${serializeClaudeStreamJsonInput([{ type: 'text', text }])}\n`
  return new Promise<boolean>((resolve, reject) => {
    stdin.write(line, (error) => {
      if (error) {
        // Part of the line may already be in the pipe: not provably unsent.
        reject(new Error('native_session_append_unverifiable'))
        return
      }
      resolve(true)
    })
  })
}
