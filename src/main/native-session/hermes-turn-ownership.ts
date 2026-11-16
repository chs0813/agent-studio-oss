import type { HermesGatewayState } from './hermes-gateway-support'

export function interruptHermesTurn(
  state: HermesGatewayState,
  sessionId: string,
  turnId: string,
  error: string
): void {
  if (state.turnIds.get(sessionId) !== turnId) {
    return
  }
  state.turnIds.delete(sessionId)
  for (const key of [sessionId, `${turnId}:reasoning`, `${turnId}:segment`]) {
    state.assistantText.delete(key)
  }
  state.emit({
    binding: { agent: 'hermes', sessionId },
    error,
    lifecycle: { state: 'interrupted', turnId, timestamp: Date.now() }
  })
}

export function interruptActiveHermesTurns(state: HermesGatewayState, error: string): void {
  // Snapshot because event listeners may synchronously start a new turn.
  for (const [sessionId, turnId] of Array.from(state.turnIds)) {
    interruptHermesTurn(state, sessionId, turnId, error)
  }
}
