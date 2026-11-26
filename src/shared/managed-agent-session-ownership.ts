/**
 * Which provider sessions are a managed Agent's own.
 *
 * Why this exists: the directory used to know an Agent only by its current provider session. A
 * session it renewed away from (`/clear`, `/new`, a rename that moved its folder) and the sessions
 * Rooms run it in were then listed by their folder, so one Agent showed as several rows named after
 * folders, and opening one jumped to a differently named Agent. The Agent's record already names
 * its renewed sessions and the Room store names its Room sessions; this reads both.
 */

/** A provider session a Room runs for a managed Agent. */
export type ManagedAgentConversation = {
  provider: string
  agentId: string
  sessionId: string
}

type SessionRecord = {
  providerSession?: { id: string }
  retiredProviderSessionIds?: readonly string[]
}

/** The Agent's current session first, then the ones it renewed away from. */
export function managedAgentOwnedSessionIds(instance: SessionRecord): string[] {
  const current = instance.providerSession?.id
  return [
    ...new Set([...(current ? [current] : []), ...(instance.retiredProviderSessionIds ?? [])])
  ]
}

/** Room sessions by `provider:sessionId`. A session two Agents claim is left to neither. */
export function indexManagedAgentConversations(
  conversations: readonly ManagedAgentConversation[]
): Map<string, string> {
  const owners = new Map<string, string | null>()
  for (const conversation of conversations) {
    const key = conversationKey(conversation.provider, conversation.sessionId)
    const seen = owners.get(key)
    owners.set(
      key,
      seen === undefined || seen === conversation.agentId ? conversation.agentId : null
    )
  }
  return new Map([...owners].filter((entry): entry is [string, string] => entry[1] !== null))
}

export function conversationKey(provider: string, sessionId: string): string {
  return `${provider}:${sessionId}`
}
