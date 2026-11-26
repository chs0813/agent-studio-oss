import { indexManagedAgentConversations } from '../../../../shared/managed-agent-session-ownership'
import { settleWithin } from './runtime-list-timeout'

const CONVERSATION_OWNERS_TIMEOUT_MS = 3_000
let lastKnown: ReadonlyMap<string, string> = new Map()

/**
 * The Agent each Room session belongs to, keyed `provider:sessionId`. A slow or not-yet-ready Room
 * store keeps the last answer, so Room sessions do not flicker out to folder rows.
 */
export async function readManagedAgentConversations(): Promise<ReadonlyMap<string, string>> {
  const list = window.api?.roomV2?.listConversationOwners
  if (!list) {
    return lastKnown
  }
  try {
    const owners = await settleWithin(list(), CONVERSATION_OWNERS_TIMEOUT_MS)
    if (owners) {
      lastKnown = indexManagedAgentConversations(owners)
    }
  } catch {
    // Room store not ready yet: keep the last answer.
  }
  return lastKnown
}
