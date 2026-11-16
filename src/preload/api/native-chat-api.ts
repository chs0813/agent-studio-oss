import type { NativeQuotaRecoveryPreview } from '../../shared/native-chat-message-queue'
import type {
  NativeSessionBinding,
  NativeSessionExecutionState
} from '../../shared/native-session-adapter-types'
import type { NativeSessionControlsSnapshot } from '../../shared/native-session-controls'
import type { SessionOptionValue } from '../../shared/native-chat-session-options'
import type {
  AgentType,
  NativeChatMessage,
  NativeChatTurnLifecycle
} from '../../shared/native-chat-types'
import type {
  NativeChatCreateSessionArgs,
  NativeChatCreateSessionResult,
  NativeChatSendOptions
} from '../../shared/native-chat-session-contract'
import type { ArtifactRef } from '../../shared/agent-studio/collaboration-kernel-types'
import type {
  NativeChatQueueSnapshot,
  NativeChatQueueStatus
} from '../../shared/native-chat-message-queue'
import type {
  NativeSessionAttachment,
  NativeSessionAttachmentInput
} from '../../shared/native-session-attachments'
import type {
  NativeChatContextUsage,
  NativeChatContextCompaction
} from '../../shared/native-chat-context-usage'

// notFound marks a not-yet-on-disk miss (retry-worthy) vs a real read/parse error (#8401).
export type NativeChatReadSessionContext = Pick<NativeSessionBinding, 'cwd' | 'managedAgentId'> & {
  /** Read the archive that ends at this byte offset instead of the live tail. */
  beforeOffset?: number
}

export type NativeChatReadSessionResult =
  | {
      messages: NativeChatMessage[]
      lifecycle?: NativeChatTurnLifecycle
      hasMore?: boolean
      beforeOffset?: number
    }
  | { error: string; notFound?: true }

/** Messages appended to a live-tailed transcript since the previous emit. */
export type NativeChatAppendedMessages = NativeChatMessage[]

export type NativeChatSubscriptionFrame =
  | {
      type: 'snapshot'
      messages: NativeChatMessage[]
      hasMore: boolean
      /** Set when this snapshot starts at a compact boundary and older rows remain. */
      beforeOffset?: number
      error?: string
      lifecycle?: NativeChatTurnLifecycle
      /** No transcript exists behind this window yet — render it, but do not
       *  treat it as a settled read of the session's history. */
      pending?: boolean
    }
  | {
      type: 'replacement'
      messages: NativeChatMessage[]
      hasMore: boolean
      beforeOffset?: number
      lifecycle?: NativeChatTurnLifecycle
    }
  | {
      type: 'appended'
      messages: NativeChatMessage[]
      lifecycle?: NativeChatTurnLifecycle
    }
  | {
      type: 'event'
      contextUsage?: NativeChatContextUsage
      contextCompaction?: NativeChatContextCompaction
      messages?: NativeChatMessage[]
      message?: NativeChatMessage
      artifactRefs?: ArtifactRef[]
      lifecycle?: NativeChatTurnLifecycle
      error?: string
    }

/** Wire payload for the `nativeChat:appended` push channel. */
export type NativeChatAppendedPayload = {
  subscriptionId: string
  frame: NativeChatSubscriptionFrame
}

export type NativeChatSubscribeArgs = {
  /** Unique per-caller id, echoed on every append so multiple live panes in
   *  one renderer don't cross-talk. */
  subscriptionId: string
  agent: AgentType
  sessionId: string
  /** Authoritative transcript path from the agent hook (providerSession). */
  transcriptPath?: string
  /** Local workspace identity for provider-owned context refresh. */
  cwd?: string
  managedAgentId?: string
  /** First snapshot size; later readSession calls grow this for pagination. */
  limit?: number
}

export type NativeChatActionResult =
  | { ok: true; queueItemId?: string; queueStatus?: NativeChatQueueStatus }
  | { ok: false; error: string }

export type NativeChatApi = {
  acknowledgeApproval(binding: NativeSessionBinding, requestId: string): Promise<void>
  getControls(binding: NativeSessionBinding): Promise<NativeSessionControlsSnapshot | null>
  refreshControls?(binding: NativeSessionBinding): Promise<NativeSessionControlsSnapshot | null>
  setControl(
    binding: NativeSessionBinding,
    id: string,
    value: SessionOptionValue
  ): Promise<NativeSessionControlsSnapshot>
  runCommand(binding: NativeSessionBinding, command: string, argument?: string): Promise<void>
  respondApproval(binding: NativeSessionBinding, requestId: string, optionId: string): Promise<void>
  onControlsChanged(listener: (binding: NativeSessionBinding) => void): () => void
  getAttachmentInput: (agent: AgentType) => Promise<NativeSessionAttachmentInput>
  describeAttachmentPath: (path: string) => Promise<NativeSessionAttachment>
  getQueue: (
    agent: AgentType,
    sessionId: string,
    options?: NativeChatSendOptions
  ) => Promise<NativeChatQueueSnapshot>
  cancelQueued: (
    agent: AgentType,
    sessionId: string,
    itemId: string,
    options?: NativeChatSendOptions
  ) => Promise<NativeChatActionResult>
  previewQuotaRecovery: (
    agent: AgentType,
    sessionId: string,
    options?: NativeChatSendOptions
  ) => Promise<NativeQuotaRecoveryPreview>
  recoverQuota: (
    agent: AgentType,
    sessionId: string,
    expectedItemIds: string[],
    options?: NativeChatSendOptions
  ) => Promise<NativeChatActionResult>
  /** Send a waiting message now: it goes first and the reply in progress stops. */
  steerQueued: (
    agent: AgentType,
    sessionId: string,
    itemId: string,
    options?: NativeChatSendOptions
  ) => Promise<NativeChatActionResult>
  retryQueued: (
    agent: AgentType,
    sessionId: string,
    itemId: string,
    options?: NativeChatSendOptions & { retryMode?: 'new_attempt' }
  ) => Promise<NativeChatActionResult>
  resolveUnknown: (
    agent: AgentType,
    sessionId: string,
    itemId: string,
    resolution: 'completed' | 'interrupted' | 'not_sent',
    options?: NativeChatSendOptions
  ) => Promise<NativeChatActionResult>
  resolveExternalUnknown: (
    agent: AgentType,
    sessionId: string,
    options?: NativeChatSendOptions
  ) => Promise<NativeChatActionResult>
  reviewExternalUnknown: (
    agent: AgentType,
    sessionId: string,
    options?: NativeChatSendOptions
  ) => Promise<NativeSessionExecutionState>
  onQueueChanged: (listener: (snapshot: NativeChatQueueSnapshot) => void) => () => void
  /** Read the on-disk transcript for an agent + session id, windowed to the most recent `limit`
   *  turns. `transcriptPath` is the hook-reported authoritative path, preferred over the id glob. */
  readSession: (
    agent: AgentType,
    sessionId: string,
    limit?: number,
    transcriptPath?: string,
    context?: NativeChatReadSessionContext
  ) => Promise<NativeChatReadSessionResult>
  /** Live-tail a transcript. The first frame is a bounded race-safe snapshot;
   *  later frames contain only newly appended messages. */
  subscribe: (
    args: NativeChatSubscribeArgs,
    onFrame: (frame: NativeChatSubscriptionFrame) => void
  ) => () => void
  /** Create and persist a durable provider session for a managed Agent. */
  createSession: (args: NativeChatCreateSessionArgs) => Promise<NativeChatCreateSessionResult>
  /** Send through the provider adapter; the terminal remains a separate fallback. */
  send: (
    agent: AgentType,
    sessionId: string,
    text: string,
    options?: NativeChatSendOptions
  ) => Promise<NativeChatActionResult>
  abort: (
    agent: AgentType,
    sessionId: string,
    options?: NativeChatSendOptions
  ) => Promise<NativeChatActionResult>
}
