import type { AgentType } from '../../shared/agent-status-types'
import type { NativeChatSendOptions } from '../../shared/native-chat-session-contract'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'

type NativeChatSessionRequest = NativeChatSendOptions & { agent: AgentType; sessionId: string }

export type ManagedAgentLookupStore = {
  getManagedAgentInstances?(): {
    id?: string
    system?: string
    disabled?: boolean
    workspaceId?: string
    providerSession?: { id?: string }
    providerSessionLifecycle?: string
  }[]
}

export function toNativeSessionBinding(args: NativeChatSessionRequest): NativeSessionBinding {
  // A model is only ever the one chosen for this turn/session; the native session owns the rest.
  const model = typeof args.model === 'string' ? args.model : undefined
  const effort = typeof args.effort === 'string' ? args.effort : undefined
  return {
    agent: args.agent,
    sessionId: args.sessionId,
    ...(args.sourceSessionId ? { sourceSessionId: args.sourceSessionId } : {}),
    ...(args.managedAgentId ? { managedAgentId: args.managedAgentId } : {}),
    ...(typeof args.workspaceId === 'string' && args.workspaceId
      ? { workspaceId: args.workspaceId }
      : {}),
    ...(args.cwd ? { cwd: args.cwd } : {}),
    ...(args.transcriptPath ? { transcriptPath: args.transcriptPath } : {}),
    ...(args.agentInstanceId ? { agentInstanceId: args.agentInstanceId } : {}),
    ...(model ? { model } : {}),
    ...(effort ? { effort } : {})
  }
}
