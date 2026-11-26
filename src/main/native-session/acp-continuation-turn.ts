/**
 * No agent output for this long ends a continuation turn.
 * Why 60s: ACP sends nothing while the model generates. On 11-22 Antigravity woke on its own
 * background command, its reply was discarded as a malformed call and retried, and it was quiet
 * for 31s. At 20s Studio called it idle and sent a private message into the live run. The agent
 * answered only the message and stopped, and E16 sat idle until someone asked again.
 */
export const ACP_CONTINUATION_IDLE_MS = 60_000
/** Chunks this close behind a prompt's reply are the reply's own flush, not new work. */
export const ACP_CONTINUATION_GRACE_MS = 1_500
/** With a run-state reader, quiet this long first asks the system whether it still runs. */
export const ACP_RUN_STATE_FIRST_CHECK_MS = 10_000
/** While the system says it runs, it is asked again this often. */
export const ACP_RUN_STATE_RECHECK_MS = 5_000
/** A system that says it runs but sends nothing for this long is treated as quiet anyway. */
export const ACP_RUN_STATE_HOLD_MS = 30 * 60_000

/**
 * The system's own record of whether a session's run is still going: true, false, or null when
 * it cannot tell. ACP has no such signal; the agent is silent while its model generates.
 */
export type AcpRunState = () => boolean | null

const AGENT_WORK_UPDATES = new Set([
  'agent_message_chunk',
  'agent_message',
  'agent_thought_chunk',
  'tool_call',
  'tool_call_update',
  'plan'
])

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** True for an update that is the agent doing work (text, thinking, tools, a plan). */
export function isAcpAgentWorkUpdate(params: Record<string, unknown> | undefined): boolean {
  const nested = params?.update ?? params?.sessionUpdate
  const update = isRecord(nested) ? nested : params
  return AGENT_WORK_UPDATES.has(String(update?.sessionUpdate ?? update?.type ?? ''))
}

/**
 * Why: Antigravity can answer session/prompt with end_turn and keep working; its commit and
 * hand-off note arrived after the turn closed, and Studio dropped the text and hid the tools.
 * Agent work that arrives after a Studio prompt settled opens a turn of its own instead, so the
 * chat shows it as running and its result is kept; it ends when the agent goes quiet.
 */
export class AcpContinuationTurns {
  private timer: ReturnType<typeof setTimeout> | null = null
  private settleCheck: ReturnType<typeof setTimeout> | null = null
  private baseTurnId: string | null = null
  private settledAt = 0
  private count = 0

  constructor(
    private readonly idleMs = ACP_CONTINUATION_IDLE_MS,
    private readonly graceMs = ACP_CONTINUATION_GRACE_MS,
    private readonly now: () => number = Date.now,
    private readonly runState?: AcpRunState
  ) {}

  /** Whether the system says it still runs; null without a reader or when it cannot tell. */
  running(): boolean | null {
    try {
      return this.runState?.() ?? null
    } catch {
      return null
    }
  }

  /** A Studio prompt started; later continuations are named after it. */
  promptStarted(turnId: string): void {
    this.cancel()
    this.cancelSettleCheck()
    this.baseTurnId = turnId
    this.count = 0
  }

  promptSettled(): void {
    this.cancel()
    this.settledAt = this.now()
  }

  /** The id for a continuation that this update should open, or null when it should not. */
  openFor(params: Record<string, unknown> | undefined): string | null {
    if (!this.baseTurnId || !isAcpAgentWorkUpdate(params)) {
      return null
    }
    if (this.now() - this.settledAt < this.graceMs) {
      return null
    }
    return this.next()
  }

  /**
   * Once a reply's own flush is over, asks the system whether its run still goes; when it does,
   * open receives the id of the continuation that shows it, though ACP sent nothing.
   */
  checkRunAfterSettle(open: (turnId: string) => void): void {
    this.cancelSettleCheck()
    if (!this.runState) {
      return
    }
    this.settleCheck = setTimeout(() => {
      this.settleCheck = null
      if (this.baseTurnId && this.running() === true) {
        open(this.next())
      }
    }, this.graceMs + 100)
    this.settleCheck.unref?.()
  }

  private cancelSettleCheck(): void {
    if (this.settleCheck) {
      clearTimeout(this.settleCheck)
      this.settleCheck = null
    }
  }

  private next(): string {
    this.count += 1
    return `${this.baseTurnId}:continued:${this.count}`
  }

  /**
   * Restarts the quiet timer; settle runs once the agent stops sending work. With a run-state
   * reader the system decides: it settles as soon as the system says it stopped, and holds while
   * it says it runs. Without one, or when it cannot tell, quiet for idleMs settles.
   */
  touch(settle: () => void): void {
    this.cancel()
    const quietFrom = this.now()
    const arm = (delay: number) => {
      this.timer = setTimeout(() => {
        this.timer = null
        const quiet = this.now() - quietFrom
        const running = this.running()
        if (running === true && quiet < ACP_RUN_STATE_HOLD_MS) {
          arm(ACP_RUN_STATE_RECHECK_MS)
        } else if (running === null && quiet < this.idleMs) {
          arm(Math.min(ACP_RUN_STATE_RECHECK_MS, this.idleMs - quiet))
        } else {
          settle()
        }
      }, delay)
      this.timer.unref?.()
    }
    arm(this.runState ? Math.min(ACP_RUN_STATE_FIRST_CHECK_MS, this.idleMs) : this.idleMs)
  }

  cancel(): void {
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
  }

  clear(): void {
    this.cancel()
    this.cancelSettleCheck()
    this.baseTurnId = null
    this.settledAt = 0
    this.count = 0
  }
}
