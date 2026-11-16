import { normalizeAgentProviderSession } from '../../shared/agent-session-resume'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import {
  managedAgentWorkspaceHost,
  type ManagedAgentWorkspaceSource
} from '../native-session/managed-agent-workspace-host'

/** Task Bus uses an existing Studio-owned conversation, never provider discovery. */
export function nativeSessionBindingForManagedAgent(
  agent: ManagedAgentInstance,
  workspaceSource?: Partial<ManagedAgentWorkspaceSource>
): NativeSessionBinding | null {
  if (
    managedAgentWorkspaceHost(agent.workspaceId, workspaceSource) !== 'local' ||
    !agent.providerSession
  ) {
    return null
  }
  const providerSession = normalizeAgentProviderSession(agent.providerSession)
  if (!providerSession) {
    return null
  }
  return {
    agent: agent.system,
    sessionId: providerSession.id,
    managedAgentId: agent.id,
    ...(agent.workspacePath ? { cwd: agent.workspacePath } : {}),
    ...(providerSession.transcriptPath ? { transcriptPath: providerSession.transcriptPath } : {})
  }
}
