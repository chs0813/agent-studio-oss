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
