import type { NativeCliSessionOptions } from './native-cli-session-options'
import { studioDiagnosticErrorCode } from '../observability/studio-diagnostic-fields'
import type {
  NativeSessionBinding,
  NativeSessionExecutionState
} from '../../shared/native-session-adapter-types'
import type { ActiveNativeCliTurn } from './native-cli-session-turn'
import { NativeCliTurnLedger } from './native-cli-turn-ledger'
import { NativeCliStoppingTurns } from './native-cli-stopping-turns'
import {
  markClaudeStructuredChildExited,
  markClaudeStructuredChildSpawned
} from '../claude-accounts/live-pty-gate'

/** Evidence follows actual child close, independently of scheduling/abort cleanup. */
export class NativeCliExecutionEvidence {
  private readonly turns = new Map<
    string,
    { binding: NativeSessionBinding; live: Set<ActiveNativeCliTurn>; exited: string[] }
  >()

  /** Stopped turns whose child has not exited yet; a session's next turn waits for them. */
  readonly stopping = new NativeCliStoppingTurns()

  /** The ledger only answers for sessions this process has not run (native-cli-turn-ledger.ts). */
  private readonly ledger?: NativeCliTurnLedger

  constructor(options?: () => Pick<NativeCliSessionOptions, 'turnLedgerFile'>) {
    this.ledger = options && new NativeCliTurnLedger(() => options().turnLedgerFile?.())
  }

  inspect(
    agent: string,
    binding: NativeSessionBinding,
    preparing: boolean,
    turnId?: string
  ): NativeSessionExecutionState {
    if (binding.agent !== agent) {
      return 'unverifiable'
    }
    const evidence = this.turns.get(binding.sessionId)
    if (
      evidence &&
      ((binding.cwd ?? null) !== (evidence.binding.cwd ?? null) ||
        (binding.agentInstanceId ?? null) !== (evidence.binding.agentInstanceId ?? null))
    ) {
      return 'unverifiable'
    }
    if (preparing || evidence?.live.size) {
      return 'live'
    }
    if (!evidence) {
      return this.ledger?.previousRunState(binding) ?? 'unverifiable'
    }
    return turnId && evidence.exited.includes(turnId) ? 'exited' : 'unverifiable'
  }

  observe(turn: ActiveNativeCliTurn): void {
    const { binding } = turn
    const execution = this.turns.get(binding.sessionId) ?? {
      binding,
      live: new Set<ActiveNativeCliTurn>(),
      exited: []
    }
    execution.live.add(turn)
    execution.binding = binding
    execution.exited = []
    this.turns.set(binding.sessionId, execution)
    // Why: the Claude account owner protects credentials only for Claude processes it knows
    // are running; an account switch during an unregistered turn could log that turn out.
    const gateKey = `${binding.sessionId}:${turn.turnId}`
    markClaudeStructuredChildSpawned(gateKey)
    this.ledger?.started(binding, turn.child.pid, turn.turnId)
    // abort removes the turn from scheduling before the child really exits.
    turn.child.once('close', () => {
      markClaudeStructuredChildExited(gateKey)
      this.ledger?.closed(binding.sessionId, turn.child.pid)
      execution.live.delete(turn)
      if (execution.live.size === 0) {
        execution.exited = [turn.turnId, ...(turn.providerTurnId ? [turn.providerTurnId] : [])]
      }
    })
  }
}

export function recordCompletedCliRoleContext(
  turn: ActiveNativeCliTurn,
  record: NativeCliSessionOptions['recordRoleContext']
): void {
  if (!turn.identityError && turn.terminalResult?.ok && turn.providerTurnId) {
    try {
      record?.(turn.binding, turn.roleContext ?? null, turn.providerTurnId)
    } catch (cause) {
      // A local evidence write must not reject a completed provider turn and cause a replay.
      console.warn(studioDiagnosticErrorCode(cause, 'claude_role_context_recording_failed'))
    }
  }
}
