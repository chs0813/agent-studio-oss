import type { StudioAgentSettings } from '../../shared/studio-agent-settings'
import type { ManagedAgentModelSettings } from './claude-agent-session-settings'

/** The settings object Claude and Codex already share. Null until that object is created. */
let source: ManagedAgentModelSettings | null = null

export function attachSavedAgentModelSource(settings: ManagedAgentModelSettings | null): void {
  source = settings
}

/** Saved `agent:<id>:model` from the shared settings, or null when nobody saved one. */
export function readSavedAgentModel(agentId: string): string | null {
  const model = source?.model({
    agent: 'claude',
    sessionId: 'organization-display',
    managedAgentId: agentId
  })?.model
  return model ?? null
}

function bindingFor(agentId: string) {
  return { agent: 'claude', sessionId: 'organization-display', managedAgentId: agentId } as const
}

/** An Agent's model, thinking level and execution permission as every session reads them. */
export function readSavedAgentSettings(
  agentId: string,
  system: 'claude' | 'codex'
): StudioAgentSettings {
  const binding = bindingFor(agentId)
  const chosen = source?.model(binding) ?? {}
  return {
    model: chosen.model ?? null,
    effort: chosen.effort ?? null,
    permission: source?.permission(binding, system) ?? null
  }
}

/** Saves the given fields for every session of the Agent; a new model drops the old level. */
export function saveAgentSettings(
  agentId: string,
  system: 'claude' | 'codex',
  next: { model?: string; effort?: string; permission?: string }
): StudioAgentSettings {
  if (!source) {
    throw new Error('studio_agent_settings_unavailable')
  }
  const binding = bindingFor(agentId)
  if (next.model) {
    source.rememberPick(binding, 'model', next.model)
  }
  if (next.effort) {
    source.rememberPick(binding, 'effort', next.effort)
  }
  if (next.permission) {
    source.setPermission(binding, system, next.permission)
  }
  return readSavedAgentSettings(agentId, system)
}
