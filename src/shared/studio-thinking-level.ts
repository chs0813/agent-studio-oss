/**
 * The thinking level a managed Agent runs at until someone picks one for it (user rule
 * 2026-10-30): Opus models stay on medium, every other model runs on high.
 * Returns undefined when the model is not known yet, so the session keeps its recorded level.
 */
export function ruleThinkingLevel(model: string | null | undefined): 'medium' | 'high' | undefined {
  if (!model) {
    return undefined
  }
  return /opus/i.test(model) ? 'medium' : 'high'
}

/**
 * Systems whose Studio sessions take a thinking level. Hermes, Grok and the desktop systems do
 * not expose one through Studio, so the rule is not applied to them.
 */
export const THINKING_LEVEL_SYSTEMS = ['claude', 'codex'] as const

type TurnChoiceFields = { model?: string | null; effort?: string | null }

/**
 * Model and thinking level for one Claude or Codex turn. Display and the request both use this.
 * This turn's binding wins, then the Agent's saved choice, then the Studio rule for a managed
 * Agent, then the thread's last recorded level.
 */
export function resolveTurnModelChoice(input: {
  binding: TurnChoiceFields & { managedAgentId?: string | null }
  saved?: TurnChoiceFields
  recorded?: TurnChoiceFields
  /** Model the rule sees when the turn still has none. Codex passes one so a managed Agent stays high. */
  ruleModelFallback?: string
}): { model?: string; effort?: string } {
  const model = firstText(input.binding.model, input.saved?.model, input.recorded?.model)
  const effort = firstText(
    input.binding.effort,
    input.saved?.effort,
    input.binding.managedAgentId ? ruleThinkingLevel(model ?? input.ruleModelFallback) : undefined,
    input.recorded?.effort
  )
  return { ...(model ? { model } : {}), ...(effort ? { effort } : {}) }
}

type AgentModelChoice = { model?: string; effort?: string }

/** Codex picks and the thread's last reasoning effort, resolved by resolveTurnModelChoice. */
export function codexTurnChoice<
  TBinding extends {
    managedAgentId?: string | null
    model?: string | null
    effort?: string | null
    sessionId: string
  }
>(
  binding: TBinding,
  picks: AgentModelChoice,
  host: {
    modelSettings?: { model(binding: TBinding): AgentModelChoice }
    effort?(sessionId: string): string | undefined
  }
): AgentModelChoice {
  const stored = host.modelSettings?.model(binding) ?? {}
  return resolveTurnModelChoice({
    binding,
    saved: { model: stored.model ?? picks.model, effort: stored.effort ?? picks.effort },
    recorded: { effort: host.effort?.(binding.sessionId) },
    ruleModelFallback: 'codex'
  })
}

/**
 * Claude and Codex keep a per-agent tier. Every other system shares one model, so an Agent
 * with no tier still shows that system's default instead of an empty value.
 */
function sharesSystemModel(system: string | null | undefined): boolean {
  return !!system && system !== 'claude' && system !== 'codex'
}

/**
 * Model shown for an Agent. The saved `agent:<id>:model` wins. Otherwise Claude and Codex use
 * their tier, and every other system uses the one default for that system.
 */
export function displayedAgentModel(input: {
  system?: string | null
  savedModel?: string | null
  tierModel?: string | null
  /** Standard model for a system whose Agents all share one model. */
  systemDefaultModel?: string | null
}): string | null {
  const recorded = sharesSystemModel(input.system) ? input.systemDefaultModel : input.tierModel
  return (
    resolveTurnModelChoice({
      binding: {},
      saved: { model: input.savedModel },
      recorded: { model: recorded }
    }).model ?? null
  )
}

function firstText(...values: (string | null | undefined)[]): string | undefined {
  for (const value of values) {
    if (value) {
      return value
    }
  }
  return undefined
}
