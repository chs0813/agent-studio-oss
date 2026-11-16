import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import { resolveClaudeAiConnectors } from '../../shared/claude-ai-connectors'
import { resolveManagedAgentInstance } from './managed-agent-role-context'
import type { OpenClawCreatedSessionStore } from './openclaw-created-session-persist'
import { hasStudioClaudeAiConnectorGrant } from './studio-session-tool-binding'

/**
 * claude.ai connector choice for one Studio Claude session: an active temporary grant first,
 * then the user's per-Agent preference, then the user's default (off unless changed).
 */
export function resolveStudioClaudeAiConnectors(
  store: OpenClawCreatedSessionStore | null,
  binding: NativeSessionBinding
): boolean | undefined {
  const managedAgentId = resolveManagedAgentInstance(store, binding)?.id
  return resolveClaudeAiConnectors(
    { ...binding, managedAgentId },
    store?.getManagedAgentDirectory?.().profiles ?? [],
    store?.getSettings?.().claudeAiConnectorsDefaultEnabled,
    hasStudioClaudeAiConnectorGrant(managedAgentId)
  )
}
