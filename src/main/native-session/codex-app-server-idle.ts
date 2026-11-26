import { CodexAppServerConnection } from './codex-app-server-connection'
import { ANY_NATIVE_SESSION, type IdleSessionTest } from './native-session-idle-release'

/**
 * The one app-server all Codex threads share, stopped once no thread used it for the idle window.
 * A use arriving during the stop waits for the exit, then starts a fresh app-server and resumes
 * the thread; the thread itself lives in Codex's own history.
 */
export class CodexIdleAppServerConnection extends CodexAppServerConnection {
  /** Sends still delivering, per thread; a thread with one is never stopped. */
  protected readonly pendingSends = new Map<string, number>()
  private idleStop: Promise<void> | null = null

  protected override async ensureConnected(): Promise<void> {
    while (this.idleStop) {
      await this.idleStop.catch(() => undefined)
    }
    return super.ensureConnected()
  }

  async releaseIdle(isIdle: IdleSessionTest): Promise<number> {
    const connection = this.connection
    if (
      !connection ||
      connection.closed ||
      this.closePromise ||
      this.idleStop ||
      this.pendingSends.size > 0 ||
      this.turnIds.size > 0 ||
      !isIdle(ANY_NATIVE_SESSION)
    ) {
      return 0
    }
    const stop = (async () => {
      if (!(await connection.close())) {
        throw new Error('Codex app-server process exit is unverifiable')
      }
      if (this.connection === connection) {
        this.rejectAll(new Error('Codex app-server stopped while idle'))
      }
    })()
    this.idleStop = stop.finally(() => {
      this.idleStop = null
    })
    try {
      await this.idleStop
      return 1
    } catch (error) {
      // The dead connection stays until its exit is observed; ensureConnected never runs two.
      console.warn('[native-session] idle Codex app-server did not stop cleanly', error)
      return 0
    }
  }
}
