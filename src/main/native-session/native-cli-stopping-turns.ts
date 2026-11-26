import { interruptNativeCliTurn, type NativeCliInterruptTarget } from './native-cli-interrupt'

/**
 * Stopped CLI turns whose process has not exited yet, by session. The next turn of a session
 * waits here: two CLIs resuming one session would both write its transcript.
 */
export class NativeCliStoppingTurns {
  private readonly stopping = new Map<string, Promise<void>>()

  /** Stops the turn's child; resolves once it has exited or been signalled. */
  interrupt(sessionId: string, child: NativeCliInterruptTarget): Promise<void> {
    const stopped = interruptNativeCliTurn(child)
    const settled = stopped.catch(() => undefined)
    this.stopping.set(sessionId, settled)
    void settled.then(() => {
      if (this.stopping.get(sessionId) === settled) {
        this.stopping.delete(sessionId)
      }
    })
    return stopped
  }

  /**
   * What the session's next turn waits for: its stopped child and any other pending work, or
   * nothing, so a turn with nothing to wait for still starts in the same tick.
   */
  before(
    sessionId: string,
    also: ReadonlyMap<string, Promise<void>>
  ): Promise<unknown> | undefined {
    const pending = [this.stopping.get(sessionId), also.get(sessionId)].filter(
      (wait): wait is Promise<void> => wait !== undefined
    )
    return pending.length > 0 ? Promise.all(pending) : undefined
  }
}
