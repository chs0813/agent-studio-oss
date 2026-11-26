import type { NativeSessionControls } from './native-session-controls'
import type { AgentType } from './agent-status-types'
import type { NativeSessionRuntimeFacts } from './native-session-runtime-facts'
import type { NativeChatMessage, NativeChatTurnLifecycle } from './native-chat-types'
import type { NativeSessionToolSet } from './native-session-tool-types'
import type { NativeSessionRequestOrigin } from './native-session-request-origin'
import type {
  NativeChatContextUsage,
  NativeChatContextCompaction
} from './native-chat-context-usage'
import type {
  NativeSessionAttachment,
  NativeSessionAttachmentInput
} from './native-session-attachments'
import type {
  ArtifactRef,
  NativeSessionAdapterCapabilities
} from './agent-studio/collaboration-kernel-types'

/** Provider-owned identity used to reopen one agent conversation. */
export type NativeSessionBinding = {
  agent: AgentType
  /** Durable provider session id. Never use a PTY id as this value. */
  sessionId: string
  /** Studio-owned managed Agent identity. Required to persist a new OpenClaw
   * Gateway key; never used as the provider session id. */
  managedAgentId?: string | null
  /** Read original metadata when creating an isolated child conversation. */
  sourceSessionId?: string
  /** Optional provider-local agent/process identity used by discovery. */
  agentInstanceId?: string | null
  /** Non-secret provider model alias selected by a Studio-managed Agent. */
  model?: string | null
  /** Provider-validated reasoning effort for this turn, when supported. */
  effort?: string | null
  workspaceId?: string
  cwd?: string | null
  transcriptPath?: string | null
}

export type NativeQuotaIdentity = Readonly<{ provider: string; credentialRef: string }>

export type NativeSessionEvent = {
  /** Actual launch credential identity, when verified by the execution owner. */
  quotaIdentity?: NativeQuotaIdentity
  /** Explicit native provider error for this turn, never inferred from another session. */
  quotaExhausted?: true
  /** Execution owner verified an explicit quota refusal before any task activity in this turn. */
  quotaExecutionNotStarted?: true
  /** Provider reset estimate; never sufficient evidence to resume execution. */
  quotaResetAt?: string
  controlsChanged?: boolean
  /** Reported by the native approval owner, not inferred from silence. */
  awaitingApproval?: boolean
  binding: NativeSessionBinding
  contextUsage?: NativeChatContextUsage
  contextCompaction?: NativeChatContextCompaction
  /** Session-only push frames must not complete a receipt-verified consumer. */
  correlation?: 'session'
  messages?: NativeChatMessage[]
  message?: NativeChatMessage
  /** Provider-neutral artifact metadata; the artifact body stays external. */
  artifactRefs?: ArtifactRef[]
  lifecycle?: NativeChatTurnLifecycle
  error?: string
  /** True only when the provider proves this exact turn ended unsuccessfully, never for transport loss. */
  terminalFailure?: boolean
}

export type NativeSessionSendResult = { turnId: string }
export type NativeSessionDurableTurnReceipt = {
  reply: string
  messageId?: string
  terminalFailure?: true
  errorCode?: string
  /** True only when the transcript proves the provider rejected the prompt before any work began. */
  notExecuted?: true
}
export type NativeSessionCommandReceiptRequest = {
  text: string
  startedAt: string
  completedAt: string
}
/** Host bridge behavior, not a grant or the provider's effective sandbox configuration. */
export type NativeSessionHostPolicyFacts = {
  generalApproval: 'decline' | 'cancelled'
  toolBridge: 'thread-scoped' | 'room-namespace'
  sandboxOverride: 'read-only' | null
}
export type NativeSessionSendOptions = {
  requestOrigin?: NativeSessionRequestOrigin
  beforeSend: (quotaIdentity?: NativeQuotaIdentity) => void
  /** Recheck authorization before a provider-side setup mutation; this does not mark a prompt submitted. */
  beforeMutation?: () => void
  /** The prompt is held back while the session is compacted first; it has not been submitted. */
  onPreparing?: (phase: 'compacting') => void
  attachments?: readonly NativeSessionAttachment[]
  /** Stable Room wake key, used only by providers with a durable exact-turn receipt. */
  roomWakeId?: string
}

export type NativeSessionExecutionState = 'live' | 'unverifiable' | 'exited'

/** Work an Agent still runs after its turn ended (a background command or sub-agent). */
export type NativeSessionBackgroundWork = {
  binding: NativeSessionBinding
  /** Epoch ms Studio first saw this work outlive its turn. */
  since: number
}

export type NativeSessionAdapter = Partial<NativeSessionControls> & {
  /**
   * Append to this exact active turn without interrupting it; false proves it was not appended.
   * The turn is named by its provider id or by the queue attempt that started it.
   */
  appendInput?(
    binding: NativeSessionBinding,
    text: string,
    input: { expectedTurnId?: string; expectedAttemptId?: string; clientRequestId: string }
  ): Promise<boolean>
  /** Owning-host evidence for session execution, not a cached UI status or a missing connection. */
  inspectExecutionState?(
    binding: NativeSessionBinding,
    turnId?: string
  ): Promise<NativeSessionExecutionState>
  /** Read the actual local launch identity without starting a provider turn. */
  getQuotaIdentity?(binding: NativeSessionBinding): Promise<NativeQuotaIdentity | null>
  /** Provider history bypasses filesystem transcript parsing and watching. */
  readonly historySource?: 'adapter'
  readonly capabilities: NativeSessionAdapterCapabilities
  readonly hostPolicy?: NativeSessionHostPolicyFacts
  /** Load original installation metadata without starting a provider turn. */
  prepareMetadata?(): Promise<void>
  /**
   * Stop agent processes of sessions `isIdle` reports unused that no turn, background work or
   * writer holds; the next use reopens the session. Resolves with how many processes stopped.
   */
  releaseIdle?(isIdle: (sessionId: string) => boolean): Promise<number>
  /** True when a bound session's durable record is gone, so resuming it can never succeed. */
  isSessionLost?(binding: NativeSessionBinding): Promise<boolean>
  /** True when another app holds the session's writer, so Studio could only read it. */
  isSessionHeldElsewhere?(binding: NativeSessionBinding): Promise<boolean>
  /** Finalize the provider's own index after Studio has durably saved its SDK-created ID. */
  ensureCreatedSession?(binding: NativeSessionBinding): Promise<void>
  /** Read existing provider observations without connecting or configuring the runtime. */
  getRuntimeFacts?(sessionId: string): NativeSessionRuntimeFacts | null
  /** The models the provider offers, read without a session so a system with no Agent yet is listed. */
  listModelChoices?(): Promise<{ value: string; label: string }[]>
  /** Local input modes; codecs must still enforce negotiated provider limits at send time. */
  readonly attachmentInput?: NativeSessionAttachmentInput
  getContext?(binding: NativeSessionBinding): {
    contextUsage?: NativeChatContextUsage
    contextCompaction?: NativeChatContextCompaction
  }
  /** Refresh selected-session telemetry without reading or replaying the full transcript. */
  requestContextSnapshot?(binding: NativeSessionBinding): Promise<void>
  /** Host callbacks are scoped to provider threads; unsupported adapters omit this. */
  readonly supportsTools?: true
  readonly supportsSendGuard?: true
  /** send resolves an exact accepted provider turn id before authoritative lifecycle events finish. */
  readonly supportsTurnStartReceipt?: true
  /**
   * Session-scoped frames cannot safely correlate overlapping or delayed turns
   * by themselves. `exactSessionTurn` is a narrow opt-in for providers whose
   * session prompt is serialized and whose sendWithReceipt resolves only after
   * that prompt's terminal response; it is not a provider run id.
   */
  readonly turnCorrelation?: 'provider' | 'session' | 'durable_history'
  readonly exactSessionTurn?: true
  resume(
    binding: NativeSessionBinding,
    tools?: NativeSessionToolSet
  ): Promise<{ runtimeSessionId: string; messages: NativeChatMessage[] }>
  /** Read durable history without claiming a live provider process. */
  readHistory?(binding: NativeSessionBinding, limit: number): Promise<NativeChatMessage[] | null>
  /** Proves one exact completed or failed provider turn; null never authorizes a retry. */
  verifyDurableTurn?(
    binding: NativeSessionBinding,
    turnId: string,
    text: string,
    /** Previously verified final retained by the original caller for cold receipt review. */
    messageId?: string
  ): Promise<NativeSessionDurableTurnReceipt | null>
  /** Exact local-command evidence for legacy turns without an assistant message id. */
  verifyDurableCommand?(
    binding: NativeSessionBinding,
    request: NativeSessionCommandReceiptRequest
  ): Promise<NativeSessionDurableTurnReceipt | null>
  /** Ask the provider for a brand-new durable session id. Adapters that cannot
   * create sessions omit this; callers must treat absence as unsupported. */
  createSession?(
    binding: NativeSessionBinding,
    tools?: NativeSessionToolSet
  ): Promise<{
    runtimeSessionId: string
    /** Durable identity to persist when a provider separates its live runtime
     * handle from the stored conversation id (Hermes does this). */
    providerSessionId?: string
    /** Provider-owned durable locator, including the original profile when required. */
    transcriptPath?: string
    messages?: NativeChatMessage[]
  }>
  send(
    binding: NativeSessionBinding,
    text: string,
    options?: NativeSessionSendOptions
  ): Promise<void | NativeSessionSendResult>
  /** Stronger receipt path. With durable_history, returns the accepted marked turn id;
   * completion follows through the exact durable lifecycle event, not this promise. */
  sendWithReceipt?(
    binding: NativeSessionBinding,
    text: string,
    options?: NativeSessionSendOptions
  ): Promise<NativeSessionSendResult>
  abort(binding: NativeSessionBinding): Promise<void>
  onEvent(listener: (event: NativeSessionEvent) => void): () => void
  close(): Promise<void>
}
