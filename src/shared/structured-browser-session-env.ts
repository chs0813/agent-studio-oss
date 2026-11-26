import { hasUnsafeProviderSessionIdChars } from './agent-session-resume'

export function normalizeBrowserAgentSessionId(value: unknown): string | undefined {
  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    value.length > 512 ||
    hasUnsafeProviderSessionIdChars(value)
  ) {
    return undefined
  }
  return value
}

export function structuredBrowserSessionId(): string | undefined {
  return normalizeBrowserAgentSessionId(
    process.env.ORCA_STRUCTURED_CODEX === '1'
      ? process.env.CODEX_THREAD_ID || process.env.ORCA_AGENT_SESSION_ID
      : process.env.ORCA_AGENT_SESSION_ID
  )
}
