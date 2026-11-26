import type {
  NativeSessionBinding,
  NativeSessionExecutionState
} from '../../shared/native-session-adapter-types'
import { NativeCliTurnLedger } from './native-cli-turn-ledger'

/**
 * ACP agent processes (Antigravity, Hermes, Grok, WorkBuddy), kept across a Studio restart.
 *
 * Studio starts one ACP process per session and every turn runs inside it. A restart loses the
 * in-memory bridge, so a turn that was running at shutdown used to come back `unverifiable`:
 * its own chat stayed paused, and other chats in the same folder waited for the hold to expire
 * (2026-11-19, the Antigravity session blocking 永安检测's wt-D8/wt-D9). Recording the pid lets the
 * next Studio process prove the session's process is gone, the same evidence Claude turns use.
 */
let ledgerFile: (() => string) | undefined
const ledger = new NativeCliTurnLedger(() => ledgerFile?.())

export function configureAcpProcessLedger(file: () => string): void {
  ledgerFile = file
}

/** Records a session's ACP process until it is seen closing. */
export function trackAcpProcess(
  binding: NativeSessionBinding,
  child: { readonly pid?: number; once(event: 'close', listener: () => void): unknown }
): void {
  if (!ledgerFile) {
    return
  }
  const pid = child.pid
  ledger.started(binding, pid, 'acp-process')
  child.once('close', () => ledger.closed(binding.sessionId, pid))
}

/** For a session with no bridge in this process: `exited` when its recorded process is gone. */
export function acpPreviousRunState(binding: NativeSessionBinding): NativeSessionExecutionState {
  return ledgerFile ? ledger.previousRunState(binding) : 'unverifiable'
}
