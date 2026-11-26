import type { AgentType } from './agent-status-types'
import type { AgentProviderSessionMetadata } from './agent-session-resume'
import type { NativeSessionAttachment } from './native-session-attachments'

export type NativeChatCreateSessionArgs = {
  agent: AgentType
  /** Studio-owned Agent identity. Never used as the provider session id. */
  managedAgentId: string
  workspaceId?: string
  cwd?: string | null
  sessionId?: string
  transcriptPath?: string | null
  agentInstanceId?: string | null
  /**
   * Start a new conversation even when the Agent is bound to a usable one (`/clear`, `/new`,
   * the renew-with-handover button). Without it, create returns the existing binding.
   */
  renew?: boolean
}

export type NativeChatCreateSessionResult =
  | {
      ok: true
      sessionId: string
      providerSession: AgentProviderSessionMetadata
    }
  | { ok: false; error: string }

export type NativeChatSendOptions = {
  /** Original provider session whose settings the Room child reuses. */
  sourceSessionId?: string
  attachments?: readonly NativeSessionAttachment[]
  /** Idempotency identity for a single user submission, not a provider turn id. */
  clientRequestId?: string
  managedAgentId?: string | null
  workspaceId?: string
  cwd?: string | null
  transcriptPath?: string | null
  agentInstanceId?: string | null
  /** Non-secret, allowlisted model id selected for this provider turn/session. */
  model?: string | null
  effort?: string | null
}
