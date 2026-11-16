import { useMemo } from 'react'
import type { NativeSessionBinding } from '../../../../shared/native-session-adapter-types'

/** The session binding the chat's message queue is scoped to; stable while its parts are. */
export function useNativeChatQueueBinding({
  agent,
  sessionId,
  agentInstanceId,
  managedAgentId,
  transcriptPath,
  cwd
}: {
  agent: NativeSessionBinding['agent']
  sessionId: string | null
  agentInstanceId: string | null
  managedAgentId?: string | null
  transcriptPath?: string | null
  cwd?: string | null
}): NativeSessionBinding | null {
  return useMemo(
    () =>
      sessionId
        ? {
            agent,
            sessionId,
            ...(agentInstanceId ? { agentInstanceId } : {}),
            ...(managedAgentId ? { managedAgentId } : {}),
            ...(transcriptPath ? { transcriptPath } : {}),
            ...(cwd ? { cwd } : {})
          }
        : null,
    [agent, sessionId, agentInstanceId, managedAgentId, transcriptPath, cwd]
  )
}
