import { useCallback } from 'react'
import type { AgentType } from '../../../../shared/agent-status-types'
import { writePendingSendCache, type NativeChatPendingSend } from './native-chat-pending'

/** The composer's Stop: aborts a Studio-run turn, or sends the TUI interrupt otherwise. */
export function useNativeChatStopAgent(args: {
  agent: AgentType
  sessionId: string | null | undefined
  managedAgentId: string | null | undefined
  providerCwd: string | null | undefined
  transcriptPath: string | null | undefined
  agentInstanceId: string | null
  useNativeProviderTransport: boolean
  pendingScope: Parameters<typeof writePendingSendCache>[0]
  interactiveSend: { cancel: () => void }
  setWorkingInterrupted: (value: boolean) => void
  setPending: (value: NativeChatPendingSend[]) => void
}): () => void {
  const {
    agent,
    sessionId,
    managedAgentId,
    providerCwd,
    transcriptPath,
    agentInstanceId,
    useNativeProviderTransport,
    pendingScope,
    interactiveSend,
    setWorkingInterrupted,
    setPending
  } = args
  return useCallback(() => {
    setWorkingInterrupted(true)
    // Why: Stop after a submitted turn drops the delayed-write handle once it
    // settles, so cancelPendingSends no longer sees the optimistic id. Clear
    // the echo cache here so a cancelled prompt cannot stick as a ghost bubble.
    setPending(writePendingSendCache(pendingScope, []))
    if (useNativeProviderTransport && sessionId) {
      void window.api.nativeChat.abort(agent, sessionId, {
        ...(managedAgentId ? { managedAgentId } : {}),
        ...(providerCwd ? { cwd: providerCwd } : {}),
        ...(transcriptPath ? { transcriptPath } : {}),
        ...(agentInstanceId ? { agentInstanceId } : {})
      })
      return
    }
    interactiveSend.cancel()
  }, [
    agent,
    agentInstanceId,
    interactiveSend,
    managedAgentId,
    pendingScope,
    sessionId,
    providerCwd,
    transcriptPath,
    useNativeProviderTransport,
    setWorkingInterrupted,
    setPending
  ])
}
