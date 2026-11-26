type HeldBridge = { isQuarantined(): boolean }

/** Whether an open, unquarantined bridge may answer this read; absent means none does. */
type ReusableBridge<B> = (bridge: B) => boolean

type HeldSessions<B> = {
  writing: { has(sessionId: string): boolean }
  opening: ReadonlyMap<string, Promise<B>>
  bridges: ReadonlyMap<string, B>
  answers?: ReusableBridge<B>
}

/**
 * The bridge for a read (history, pickers, an approval): while a send or control change holds
 * the session, the holder's bridge, never reopened; otherwise `open()` once no opening is pending.
 * Why: the chat view reads with its own binding; reopening for it closed the bridge a send had
 * just opened, and the send failed with "bridge_quarantined" before reaching the Agent.
 * When no one holds it, a live bridge that `answers` the read serves it too. Why: a read after
 * the turn ended reopened the process and cancelled Antigravity's still-running background
 * command (task-4070, step status 6).
 */
export async function readerBridge<B extends HeldBridge>(
  sessionId: string,
  held: HeldSessions<B>,
  open: () => Promise<B>
): Promise<B> {
  for (;;) {
    if (held.writing.has(sessionId)) {
      await held.opening.get(sessionId)?.catch(() => undefined)
      const bridge = held.bridges.get(sessionId)
      if (!bridge || bridge.isQuarantined()) {
        throw new Error('native_session_busy')
      }
      return bridge
    }
    const pending = held.opening.get(sessionId)
    const live = held.bridges.get(sessionId)
    if (!pending && live && !live.isQuarantined() && held.answers?.(live) === true) {
      return live
    }
    if (!pending) {
      return open()
    }
    await pending.catch(() => undefined)
  }
}

/**
 * Sessions a prompt is being delivered to. Why: a controls read that reopened such a session
 * closed the bridge the send was loading, and the prompt failed with "bridge_closed" before it
 * reached the Agent.
 */
export class SendingSessions<B extends HeldBridge> {
  private readonly sending = new Set<string>()

  constructor(
    private readonly opening: ReadonlyMap<string, Promise<B>>,
    private readonly bridges: ReadonlyMap<string, B>
  ) {}

  /** Whether a send is delivering to this session now. */
  has(sessionId: string): boolean {
    return this.sending.has(sessionId)
  }

  /** Marks the session as being sent to while `deliver` runs. */
  async run<T>(sessionId: string, deliver: () => Promise<T>): Promise<T> {
    this.sending.add(sessionId)
    try {
      return await deliver()
    } finally {
      this.sending.delete(sessionId)
    }
  }

  /** A read's bridge: the one a send holds, a live one that `answers`, else `open()`. */
  reader(sessionId: string, open: () => Promise<B>, answers?: ReusableBridge<B>): Promise<B> {
    return readerBridge(
      sessionId,
      { writing: this.sending, opening: this.opening, bridges: this.bridges, answers },
      open
    )
  }

  /** The bridge a send is delivering on, never opened or resumed here; null when none holds it. */
  async held(sessionId: string): Promise<B | null> {
    if (!this.sending.has(sessionId)) {
      return null
    }
    await this.opening.get(sessionId)?.catch(() => undefined)
    const bridge = this.bridges.get(sessionId)
    if (!bridge || bridge.isQuarantined()) {
      throw new Error('native_session_busy')
    }
    return bridge
  }
}

/** Closes each bridge `keep` does not spare, dropping its entry unless a newer bridge took it. */
export async function closeBridgeEntries<B extends { close(): Promise<void> }>(
  bridges: Map<string, B>,
  keep: (sessionId: string, bridge: B) => boolean = () => false
): Promise<void> {
  await Promise.all(
    [...bridges.entries()].map(async ([key, bridge]) => {
      if (keep(key, bridge)) {
        return
      }
      await bridge.close()
      if (bridges.get(key) === bridge) {
        bridges.delete(key)
      }
    })
  )
}

/** Whether the agent works on this bridge: a turn in flight, or a command still running after it. */
export function bridgeHoldsWork(bridge: { isBusy(): boolean; hasBackgroundWork(): boolean }) {
  return bridge.isBusy() || bridge.hasBackgroundWork()
}

export { idleReleaser } from './native-session-idle-release'
