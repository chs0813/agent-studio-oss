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

/** The provider answered the turn with an error: a known failure, not an outcome to review. */
export class NativeSessionTurnFailedError extends Error {
  constructor(
    message: string,
    readonly turnId: string,
    /** The provider refused before running anything, so a resend repeats no work. */
    readonly notStarted: boolean,
    readonly code?: string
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
