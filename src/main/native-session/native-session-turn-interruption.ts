import type { NativeSessionSendResult } from '../../shared/native-session-adapter-types'
/** A native terminal interruption preserves its accepted turn identity on the error path. */
export class NativeSessionTurnInterruptedError extends Error {
  constructor(
    message: string,
    readonly turnId: string
  ) {
    super(message)
  }
}

export function nativeSessionTerminalReceipt(
  provider: string,
  result: { turnId: string; aborted: boolean }
): NativeSessionSendResult {
  if (result.aborted) {
    throw new NativeSessionTurnInterruptedError(`${provider}_turn_interrupted`, result.turnId)
  }
  return { turnId: result.turnId }
}
