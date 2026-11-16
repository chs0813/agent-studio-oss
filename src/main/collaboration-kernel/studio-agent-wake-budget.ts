/**
 * One sliding-window budget for every new Agent turn Studio starts on its own: Room wakes
 * (CollaborationWakeStore) and Agent-to-Agent private messages (StudioDirectMessageHost).
 *
 * Why: on 2026-11-08 a new build's startup inspections turned days of old faults, deadlines and
 * private-message timeouts into dozens of separate wakes. Each woken manager dispatched more
 * work, and the cascade used three accounts' five-hour windows in about twenty minutes.
 *
 * Rules:
 * - The user's own actions never wait here (wake `initiator: 'operator'`).
 * - Automatic turns are throttled, not dropped: a refused Room message stays held and is sent
 *   when `canAdmit` says there is room again; a refused private message stays queued.
 * - Reserve: once the account an Agent runs on is nearly spent, automatic turns for that Agent
 *   wait for the window to reset, so automatic work never pushes an account switch.
 *
 * The collaboration kernel repository owns the single instance for its process.
 */
export const STUDIO_AGENT_WAKE_BUDGET_EXCEEDED = 'studio_agent_wake_budget_exceeded'

export type StudioAgentWakeBudgetLimits = {
  windowMs: number
  perAgent: number
  total: number
}

export const STUDIO_AGENT_WAKE_BUDGET_LIMITS: StudioAgentWakeBudgetLimits = {
  windowMs: 15 * 60_000,
  // Busiest real quarter-hours before the incident: 17 wakes for one agent, 25 in total.
  perAgent: 12,
  total: 36
}

/** True when automatic turns for this Agent should wait for its account's window to reset. */
export type StudioAgentWakeReserve = (agentId: string) => boolean

export class StudioAgentWakeBudget {
  private readonly admitted: { agentId: string; at: number }[] = []
  private reserve: StudioAgentWakeReserve = () => false

  constructor(
    private readonly limits: StudioAgentWakeBudgetLimits = STUDIO_AGENT_WAKE_BUDGET_LIMITS,
    private readonly now: () => number = Date.now
  ) {}

  setReserve(reserve: StudioAgentWakeReserve): void {
    this.reserve = reserve
  }

  /** Whether an automatic turn for this Agent would be admitted now; records nothing. */
  canAdmit(agentId: string): boolean {
    const since = this.now() - this.limits.windowMs
    while (this.admitted.length && this.admitted[0].at <= since) {
      this.admitted.shift()
    }
    if (this.admitted.length >= this.limits.total) {
      return false
    }
    if (this.admitted.filter((entry) => entry.agentId === agentId).length >= this.limits.perAgent) {
      return false
    }
    try {
      return !this.reserve(agentId)
    } catch {
      // An unreadable quota must not stop work; the count limits still apply.
      return true
    }
  }

  /** Read-only view for the usage page: turns admitted in the current window, per Agent. */
  snapshot(): {
    limits: StudioAgentWakeBudgetLimits
    used: number
    byAgent: Record<string, number>
  } {
    const since = this.now() - this.limits.windowMs
    const recent = this.admitted.filter((entry) => entry.at > since)
    const byAgent: Record<string, number> = {}
    for (const entry of recent) {
      byAgent[entry.agentId] = (byAgent[entry.agentId] ?? 0) + 1
    }
    return { limits: this.limits, used: recent.length, byAgent }
  }

  /** Records the turn and returns true when it may start. */
  admit(agentId: string): boolean {
    if (!this.canAdmit(agentId)) {
      return false
    }
    this.admitted.push({ agentId, at: this.now() })
    return true
  }
}
