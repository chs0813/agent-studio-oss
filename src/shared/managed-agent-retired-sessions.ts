import type { AgentProviderSessionMetadata } from './agent-session-resume'

/** Enough to recognise the sessions a user may still have open after a few renewals. */
export const MANAGED_AGENT_RETIRED_SESSION_LIMIT = 20

/**
 * Why: renewing an Agent's session points its identity at a new provider session, but the old
 * session stays listed and openable. Without a record of it, the old session reads as an unbound
 * chat: turns sent there run without the Agent's identity or Studio tools, and its status shows on
 * the Agent's row while the conversation lives elsewhere. Remembering retired ids lets Studio send
 * the user, and replies addressed to that session, to the Agent's current session instead.
 */
export function normalizeRetiredProviderSessionIds(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) {
    return undefined
  }
  const ids = [
    ...new Set(
      value.filter(
        (id): id is string => typeof id === 'string' && id.length > 0 && id.length <= 200
      )
    )
  ].slice(-MANAGED_AGENT_RETIRED_SESSION_LIMIT)
  return ids.length > 0 ? ids : undefined
}

/** The retired list after the Agent's provider session changes from `previous` to `next`. */
export function retireProviderSession(
  retired: readonly string[] | undefined,
  previous: AgentProviderSessionMetadata | undefined,
  next: AgentProviderSessionMetadata | undefined
): string[] | undefined {
  const kept = (retired ?? []).filter((id) => id !== next?.id)
  if (previous?.id && previous.id !== next?.id) {
    kept.push(previous.id)
  }
  return normalizeRetiredProviderSessionIds(kept)
}

export function isRetiredProviderSession(
  agent: { providerSession?: { id: string }; retiredProviderSessionIds?: readonly string[] },
  sessionId: string
): boolean {
  return (
    agent.providerSession?.id !== sessionId &&
    (agent.retiredProviderSessionIds ?? []).includes(sessionId)
  )
}

type RetiredSessionsField = { retiredProviderSessionIds?: string[] }

/** The persisted field for a stored value: absent when there is nothing to remember. */
export function retiredSessionsField(value: unknown): RetiredSessionsField {
  const ids = normalizeRetiredProviderSessionIds(value)
  return ids ? { retiredProviderSessionIds: ids } : {}
}

/** What an update does to the retired list: only a provider-session change touches it. */
export function retiredSessionsAfterUpdate(
  previous: { providerSession?: AgentProviderSessionMetadata } & RetiredSessionsField,
  updates: { providerSession?: AgentProviderSessionMetadata }
): RetiredSessionsField {
  if (!('providerSession' in updates)) {
    return {}
  }
  return {
    retiredProviderSessionIds: retireProviderSession(
      previous.retiredProviderSessionIds,
      previous.providerSession,
      updates.providerSession
    )
  }
}
