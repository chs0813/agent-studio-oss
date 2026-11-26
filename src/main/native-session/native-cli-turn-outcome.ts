import type { ActiveNativeCliTurn } from './native-cli-session-turn'
import {
  NativeSessionTurnFailedError,
  NativeSessionTurnInterruptedError
} from './native-session-turn-interruption'
import { noteNativeQuotaRefusal } from './native-quota-refusals'
import { claudeRefusalCode } from './claude-quota-evidence'

/**
 * How a CLI turn that ended settles: the event flags it carries and the error its sender sees.
 * Why: a structured error result (quota, expired login, …) means the provider ended the turn
 * itself; before 11-18 it surfaced as an unknown outcome and asked the operator to recover it.
 */
export function nativeCliTurnOutcome(
  turn: ActiveNativeCliTurn,
  effectiveError: string | undefined,
  lifecycleTurnId: string
) {
  const valid = !turn.identityError
  const answered =
    valid && !turn.aborted && (!!turn.quotaExhausted || turn.terminalResult?.ok === false)
  const notStarted =
    answered &&
    !turn.quotaExecutionUnverifiable &&
    !turn.stderr.trim() &&
    turn.providerSessionId === turn.binding.sessionId &&
    turn.terminalResult?.ok === false
  const quotaExecutionNotStarted = !!turn.quotaExhausted && notStarted
  const loginRefused = turn.providerRefusal === 'authentication_failed'
  if ((turn.quotaExhausted || loginRefused) && turn.quotaIdentity && valid) {
    noteNativeQuotaRefusal(turn.quotaIdentity, turn.quotaExhausted ? 'quota' : 'login')
  }
  const flags = {
    ...(turn.quotaExhausted && valid ? { quotaExhausted: true as const } : {}),
    ...(quotaExecutionNotStarted ? { quotaExecutionNotStarted: true as const } : {}),
    ...(answered && effectiveError && !turn.quotaExhausted
      ? { terminalFailure: true as const }
      : {}),
    ...(turn.quotaResetAt && valid ? { quotaResetAt: turn.quotaResetAt } : {}),
    ...(turn.quotaIdentity && valid ? { quotaIdentity: turn.quotaIdentity } : {})
  }
  const rejection = (message: string): Error =>
    quotaExecutionNotStarted
      ? new NativeSessionTurnInterruptedError(message, lifecycleTurnId)
      : answered
        ? new NativeSessionTurnFailedError(
            message,
            lifecycleTurnId,
            notStarted,
            claudeRefusalCode(turn.providerRefusal)
          )
        : new Error(message)
  return { flags, rejection }
}
