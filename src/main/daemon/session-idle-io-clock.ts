import type { TuiAgent } from '../../shared/tui-agent'

const IDLE_DETACHED_SHELL_MS = 30 * 60 * 1000

/** The session facts that make a plain shell safe to reap once it has gone quiet. */
export type IdleShellCandidate = {
  readonly isAlive: boolean
  readonly isTerminating: boolean
  readonly hasAttachedClients: boolean
  readonly launchAgent: TuiAgent | null
  readonly terminalHandle: string | null
}

/** Tracks the last PTY input/output and decides whether a detached shell has idled out. */
export class SessionIdleIoClock {
  private lastIoAtMs = Date.now()

  noteIo(data: string): void {
    if (data.length > 0) {
      this.lastIoAtMs = Date.now()
    }
  }

  async isIdleDetachedShell(
    candidate: IdleShellCandidate,
    confirmShellForeground: () => Promise<boolean> | undefined
  ): Promise<boolean> {
    const lastIoAtMs = this.lastIoAtMs
    const eligible = () =>
      candidate.isAlive &&
      !candidate.isTerminating &&
      !candidate.hasAttachedClients &&
      !candidate.launchAgent &&
      !candidate.terminalHandle &&
      Date.now() - this.lastIoAtMs >= IDLE_DETACHED_SHELL_MS
    // Why the recheck: I/O or an attach during the async foreground probe must keep the shell alive.
    return (
      eligible() &&
      (await confirmShellForeground()) === true &&
      this.lastIoAtMs === lastIoAtMs &&
      eligible()
    )
  }
}
