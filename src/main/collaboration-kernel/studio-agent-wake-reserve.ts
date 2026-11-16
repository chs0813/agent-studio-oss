import type { StudioAgentWakeReserve } from './studio-agent-wake-budget'
import type { RateLimitState } from '../../shared/rate-limit-types'

/**
 * Automatic turns for an Agent wait once the five-hour window of the account its system runs on
 * reaches this share. The rest is kept for the user's own work; automatic work never drives an
 * account to its limit, so it never triggers a switch that would spend the next account too
 * (2026-11-08: three Claude accounts in twenty minutes). Applies to every system whose usage
 * Studio reads; systems without a reading (Hermes, OpenClaw, WorkBuddy) keep only the count limits.
 */
export const STUDIO_AUTOMATIC_RESERVE_PERCENT = 85

/** Agent system → the rate-limit provider whose window that system spends. */
const PROVIDER_BY_SYSTEM: Partial<Record<string, keyof RateLimitState>> = {
  claude: 'claude',
  codex: 'codex',
  grok: 'grok',
  antigravity: 'antigravity',
  gemini: 'gemini'
}

export function studioAgentWakeReserve(deps: {
  agentSystem: (agentId: string) => string | null
  /** Five-hour window used percent for a provider's active account; null when unknown. */
  sessionPercent: (provider: keyof RateLimitState) => number | null
}): StudioAgentWakeReserve {
  return (agentId) => {
    const system = deps.agentSystem(agentId)
    const provider = system ? PROVIDER_BY_SYSTEM[system] : undefined
    if (!provider) {
      return false
    }
    const percent = deps.sessionPercent(provider)
    return percent !== null && percent >= STUDIO_AUTOMATIC_RESERVE_PERCENT
  }
}

/** Reads the session window of a provider from the shared rate-limit state. */
export function rateLimitSessionPercent(
  state: Partial<RateLimitState>,
  provider: keyof RateLimitState
): number | null {
  const value = state[provider]
  return typeof value === 'object' && value !== null && 'session' in value
    ? (value.session?.usedPercent ?? null)
    : null
}
