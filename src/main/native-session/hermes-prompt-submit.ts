import { randomUUID } from 'node:crypto'
import type {
  NativeSessionBinding,
  NativeSessionSendOptions
} from '../../shared/native-session-adapter-types'
import { message, request, type HermesGatewayState } from './hermes-gateway-support'
import { interruptHermesTurn } from './hermes-turn-ownership'

/** The ordinary chat path returns before completion; durable consumers use HermesVerifiedTurns. */
export function submitHermesPrompt(
  state: HermesGatewayState,
  binding: NativeSessionBinding,
  runtimeSessionId: string,
  text: string,
  options?: NativeSessionSendOptions
): { turnId: string } {
  options?.beforeSend()
  if (state.turnIds.has(binding.sessionId) || state.hasReceiptTurn(binding.sessionId)) {
    throw new Error('Hermes conversation already has an active turn')
  }
  const turnId = `hermes-turn:${binding.sessionId}:${randomUUID()}`
  state.turnIds.set(binding.sessionId, turnId)
  state.assistantText.set(binding.sessionId, '')
  const userMessage = message(`${turnId}:user`, 'user', text)
  state.appendHistory(binding, userMessage)
  state.emit({ binding, message: userMessage })
  // User-message observers can synchronously revoke the Room capability too.
  try {
    options?.beforeSend()
  } catch (error) {
    interruptHermesTurn(
      state,
      binding.sessionId,
      turnId,
      error instanceof Error ? error.message : String(error)
    )
    throw error
  }
  state.emit({ binding, lifecycle: { state: 'working', turnId, timestamp: Date.now() } })
  // Completion and disconnect events, rather than elapsed time, own a prompt.
  void request(state, 'prompt.submit', { session_id: runtimeSessionId, text }, 0).catch(
    (error: unknown) => {
      interruptHermesTurn(
        state,
        binding.sessionId,
        turnId,
        error instanceof Error ? error.message : String(error)
      )
    }
  )
  return { turnId }
}
