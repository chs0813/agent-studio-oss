import type { Session } from './session'

export type TerminalHostIdleReapingDeps = {
  sessions: ReadonlyMap<string, Session>
  hasAgentOwner: (sessionId: string) => boolean
  kill: (sessionId: string) => Promise<unknown>
}

/** Kills detached plain shells that have idled out; one sweep at a time. */
export class TerminalHostIdleReaper {
  private reaping = false

  constructor(private readonly deps: TerminalHostIdleReapingDeps) {}

  async reap(): Promise<void> {
    if (this.reaping) {
      return
    }
    this.reaping = true
    try {
      for (const [sessionId, session] of this.deps.sessions) {
        if (
          (await session.isIdleDetachedShell()) &&
          this.deps.sessions.get(sessionId) === session &&
          !this.deps.hasAgentOwner(sessionId)
        ) {
          await this.deps.kill(sessionId)
        }
      }
    } finally {
      this.reaping = false
    }
  }
}
