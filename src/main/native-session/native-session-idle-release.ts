/**
 * Agent processes no one used for this long are stopped; the next use reopens the session from
 * its own durable history. Why: every opened session kept its CLI and MCP servers until Studio
 * quit, so idle Grok, AGY, OpenCode, WorkBuddy, Hermes and Codex processes held ~2.5 GB on a
 * 16 GB machine (user report, 2026-11-23).
 */
export const NATIVE_SESSION_IDLE_RELEASE_MS = 10 * 60_000

/** How often Studio looks for idle agent processes. */
export const NATIVE_SESSION_IDLE_SWEEP_MS = 60_000

/** True when the session has had no activity for the idle window. */
export type IdleSessionTest = (sessionId: string) => boolean

/** Session id standing for any activity of one agent system, for owners shared by all sessions. */
export const ANY_NATIVE_SESSION = '\u0000any'

type ReleasableBridge = {
  close(): Promise<void>
  isBusy(): boolean
  hasBackgroundWork?(): boolean
}

/** When each session of one agent system last showed activity (an event, a call). */
export class NativeSessionActivity {
  private readonly lastUsed = new Map<string, number>()

  constructor(private readonly now: () => number = Date.now) {}

  touch(sessionId: string): void {
    const at = this.now()
    this.lastUsed.set(sessionId, at)
    this.lastUsed.set(ANY_NATIVE_SESSION, at)
  }

  /** A session never seen starts its wait now, so an existing process is never stopped at once. */
  isIdle(sessionId: string, idleMs: number): boolean {
    const since = this.lastUsed.get(sessionId)
    if (since === undefined) {
      this.lastUsed.set(sessionId, this.now())
      return false
    }
    if (this.now() - since < idleMs) {
      return false
    }
    if (sessionId !== ANY_NATIVE_SESSION) {
      this.lastUsed.delete(sessionId)
    }
    return true
  }
}

/** Something that holds a session open: a writer set, sends in flight, a control change. */
type SessionHolder =
  | { has(sessionId: string): boolean }
  | { isChanging(sessionId: string): boolean }
  | (() => SessionHolder)

function holds(holder: SessionHolder, sessionId: string): boolean {
  if (typeof holder === 'function') {
    return holds(holder(), sessionId) // Read late: a holder made in a constructor.
  }
  return 'has' in holder ? holder.has(sessionId) : holder.isChanging(sessionId)
}

/**
 * An adapter's `releaseIdle` over its own session maps. The registry never sweeps an adapter that
 * is closing, so the adapter needs no closing check of its own. An adapter whose close quarantines
 * the bridge at once and whose next open awaits that close (WorkBuddy) passes `opening` only as a
 * holder, so no stop is parked.
 */
export function idleReleaser<B extends ReleasableBridge>(
  bridges: Map<string, B>,
  opening?: Map<string, Promise<B>>,
  ...holders: SessionHolder[]
): (isIdle: IdleSessionTest) => Promise<number> {
  return (isIdle) => releaseIdleBridges(isIdle, bridges, opening, ...holders)
}

/**
 * Stops each idle bridge no turn, background work, writer or open holds; resolves with how many
 * stopped. A stopping bridge is parked in `opening`, so a send arriving meanwhile waits for its exit
 * and then opens a fresh one; two processes never write one session.
 */
export async function releaseIdleBridges<B extends ReleasableBridge>(
  isIdle: IdleSessionTest,
  bridges: Map<string, B>,
  opening?: Map<string, Promise<B>>,
  ...holders: SessionHolder[]
): Promise<number> {
  const stops: Promise<B>[] = []
  for (const [sessionId, bridge] of bridges) {
    if (
      opening?.has(sessionId) ||
      bridge.isBusy() ||
      bridge.hasBackgroundWork?.() === true ||
      holders.some((holder) => holds(holder, sessionId)) ||
      !isIdle(sessionId)
    ) {
      continue
    }
    const forget = (stoppedCleanly: boolean) => {
      if (stoppedCleanly && bridges.get(sessionId) === bridge) {
        bridges.delete(sessionId)
      }
      if (opening?.get(sessionId) === stopped) {
        opening.delete(sessionId)
      }
      return bridge
    }
    const stopped: Promise<B> = bridge.close().then(
      () => forget(true),
      (error: unknown) => {
        // Exit unproven: keep the quarantined entry so the next use retries the close first.
        console.warn(`[native-session] idle ${sessionId} did not stop cleanly`, error)
        return forget(false)
      }
    )
    opening?.set(sessionId, stopped)
    stops.push(stopped)
  }
  await Promise.all(stops)
  return stops.length
}
