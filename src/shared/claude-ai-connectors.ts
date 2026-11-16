import type { NativeSessionBinding } from './native-session-adapter-types'

export const DEFAULT_CLAUDE_AI_CONNECTORS_ENABLED = false
export type ClaudeAiConnectorsResolver = (binding: NativeSessionBinding) => boolean | undefined

export function resolveClaudeAiConnectors(
  binding: NativeSessionBinding,
  profiles: readonly { agentId: string; claudeAiConnectorsEnabled?: boolean }[],
  defaultEnabled = DEFAULT_CLAUDE_AI_CONNECTORS_ENABLED,
  authorized = false
): boolean | undefined {
  if (binding.agent !== 'claude' || !binding.managedAgentId) {
    return undefined
  }
  return (
    authorized ||
    (profiles.find((profile) => profile.agentId === binding.managedAgentId)
      ?.claudeAiConnectorsEnabled ??
      defaultEnabled)
  )
}

export function withClaudeAiConnectorChoice<T extends { claudeAiConnectorsEnabled?: boolean }>(
  profile: T,
  choice: boolean | null | undefined
) {
  const { claudeAiConnectorsEnabled: previous, ...rest } = profile
  const value = choice === undefined ? previous : choice
  return { ...rest, ...(typeof value === 'boolean' ? { claudeAiConnectorsEnabled: value } : {}) }
}
