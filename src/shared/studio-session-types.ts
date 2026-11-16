/**
 * StudioSession type definitions — Phase 1A revised.
 *
 * Lives in /shared so renderer, mobile, and future desktop can share it.
 *
 * Key design constraints (PER-358):
 * - Provider session ID, credentials, raw transcript, env, and live handles are
 *   transport metadata only. They live in the StudioSessionBinding transport object,
 *   never in the business-persistence object or Task/Room event payload.
 * - Discovered sessions are read-only by default; explicit promote/bind required.
 * - "recent" is a recency projection, not a lifecycle mode: a session can be
 *   both "persistent" and "recent" simultaneously.
 * - "deleted" is not a lifecycle end-state: sessions are archived or cancelled
 *   and always carry audit trail; destructive deletion is prohibited.
 */
import type { AiVaultAgent } from './ai-vault-types'
import type { RuntimeSystem } from './session-runtime-types'
import type { ExecutionHostId } from './execution-host'

// ─── Source system ──────────────────────────────────────────────────────────────

export const STUDIO_SESSION_SOURCE_SYSTEMS = ['studio', 'orca', 'external'] as const
export type StudioSessionSourceSystem = (typeof STUDIO_SESSION_SOURCE_SYSTEMS)[number]

// ─── Mode ─────────────────────────────────────────────────────────────────────

/** Where a session lives and who manages it. */
export const STUDIO_SESSION_MODES = [
  /** Long-running conversation managed inside Studio; Studio Task owns lifecycle. */
  'persistent',
  /** Currently running inside a live terminal pane (Orca-owned transport). */
  'running',
  /** Short-lived session created by a Studio Task sub-goal; auto-discarded on task end. */
  'task_ephemeral',
  /** Discovered by scanning an external provider store; read-only until promoted. */
  'external_discovered',
  /** Explicitly archived by user action or after retention threshold; kept for audit. */
  'archived'
] as const
export type StudioSessionMode = (typeof STUDIO_SESSION_MODES)[number]

// ─── Lifecycle ────────────────────────────────────────────────────────────────

/** Terminal state of a session's lifecycle. */
export const STUDIO_SESSION_LIFECYCLES = [
  'active',
  'sleeping',
  'ended',
  'promoted',
  'demoted',
  'archived',
  'cancelled',
  'recovery_required'
] as const
export type StudioSessionLifecycle = (typeof STUDIO_SESSION_LIFECYCLES)[number]

// ─── Recency projection ────────────────────────────────────────────────────────

/**
 * Whether a session qualifies as "recent" for sidebar sorting/filtering.
 * A session can be both persistent AND recent simultaneously — recency is a
 * projection derived from lastInteractionAt, not a lifecycle mode.
 */
export const STUDIO_SESSION_RECENCY_PROJECTIONS = [
  /** Active within the last 7 days. */
  'recent',
  /** Older than the recent window but still within retention. */
  'stale',
  /** Outside the recent window and approaching retention expiry. */
  'expiring_soon',
  /** Retention expired; pending archive or manual review. */
  'pending_archive'
] as const
export type StudioSessionRecencyProjection = (typeof STUDIO_SESSION_RECENCY_PROJECTIONS)[number]

// ─── Retention ────────────────────────────────────────────────────────────────

export const STUDIO_SESSION_RETENTION_TIERS = [
  'session',
  'short',
  'medium',
  'long',
  'forever'
] as const
export type StudioSessionRetentionTier = (typeof STUDIO_SESSION_RETENTION_TIERS)[number]

export const STUDIO_SESSION_RETENTION_MS: Record<StudioSessionRetentionTier, number | null> = {
  session: null,
  short: 7 * 24 * 60 * 60 * 1000,
  medium: 30 * 24 * 60 * 60 * 1000,
  long: 90 * 24 * 60 * 60 * 1000,
  forever: null
}

export const RECENCY_THRESHOLD_DAYS = 7

// ─── Provenance ───────────────────────────────────────────────────────────────

export const STUDIO_SESSION_PROVENANCES = [
  /** Launched directly from Studio UI or Studio Task. */
  'studio_launch',
  /** Resumed from a session previously launched by Studio. */
  'studio_resume',
  /** Scanned from a provider store; never launched by Studio. */
  'external_scan',
  /** Promoted from external_discovered after user confirmation. */
  'promoted',
  /** Forked from an existing persistent session as a new branch. */
  'forked',
  /** Ingested from a backup or migration; provenance is approximate. */
  'ingested'
] as const
export type StudioSessionProvenance = (typeof STUDIO_SESSION_PROVENANCES)[number]

// ─── Recoverability ───────────────────────────────────────────────────────────

export type StudioSessionRecoverabilitySignal =
  | { kind: 'provider_session'; hasConversationTurns: boolean }
  | { kind: 'queued_message'; count: number }
  | { kind: 'subagent_transcript'; count: number }
  | { kind: 'none' }

// ─── Business-persistence object ─────────────────────────────────────────────

/**
 * Studio-owned persistent session identity.
 *
 * This is the business-persistence object: stored in the Orchestration DB,
 * serialized to disk, and emitted in Task/Room event payloads.
 *
 * It does NOT contain provider session IDs, credentials, raw transcript paths,
 * env vars, or live PTY handles. Those live only in StudioSessionBinding.
 */
export type StudioSession = Readonly<{
  /** Studio-owned UUID. The stable cross-system canonical key.
   *  Not derived from any provider session ID. */
  id: string

  sourceSystem: StudioSessionSourceSystem

  agent: AiVaultAgent | RuntimeSystem

  /** Lifecycle terminal state. */
  lifecycle: StudioSessionLifecycle

  mode: StudioSessionMode

  retentionTier: StudioSessionRetentionTier

  provenance: StudioSessionProvenance

  /** Last meaningful interaction (user message or agent response), ISO-8601. */
  lastInteractionAt: string | null

  recoverabilitySignal: StudioSessionRecoverabilitySignal | null

  /** ISO-8601; set from AiVaultSession.createdAt or the first Orca hook event. */
  createdAt: string | null

  /** ISO-8601; last structural change (mode, lifecycle, metadata).
   *  Distinct from lastInteractionAt so a sleeping session doesn't re-sort on tick. */
  updatedAt: string

  /** User has explicitly confirmed adoption. Required for external_discovered→persistent. */
  isConfirmed: boolean

  /** Human-readable title, from AI Vault or Orca pane title. */
  title: string | null

  /** Working directory at session start; null when unavailable. */
  cwd: string | null

  /** Git branch at session start; null when unavailable. */
  branch: string | null

  /** Model the provider recorded, when a scan found one (AI Vault); absent elsewhere. */
  model?: string | null

  /** Execution host: local, ssh:target, or runtime:env-id. */
  executionHostId: ExecutionHostId
}>

// ─── Transport binding (never in Task/Room event payload) ─────────────────────

/**
 * Stable identifier for a controlled transport binding.
 * The binding maps to the provider's native session via a controlled, opaque handle.
 * The value is allocated by Studio and stored in the binding store; it is NOT the
 * provider's raw session ID.
 */
export type StudioSessionBindingId = string

/**
 * Transport metadata object — lives only in the controlled transport layer
 * (IPC/DB binding store). NEVER emitted in Task/Room event payloads or persisted
 * as part of the business-persistence object.
 *
 * - isStudioOwned: true when Studio manages lifecycle; false when Orca or external.
 *   Drives whether Studio may mutate lifecycle on this binding.
 * - nativeSessionRef: the provider's raw session handle (session_id /
 *   conversation_id / file_path). Opaque to Studio consumers; resolved only
 *   at transport time by the binding store.
 * - runtimeRef: worktreeId / paneKey / tabId. Credentials, env, and PTY handles
 *   are Orca-owned transport state; this carries only stable re-attach identifiers.
 */
export type StudioSessionBinding = Readonly<{
  bindingId: StudioSessionBindingId

  /**
   * Studio-owned Agent identity, when this provider binding belongs to a
   * managed Agent. This is intentionally separate from the provider session
   * reference: one Agent may resume a new provider process while keeping the
   * same Studio identity.
   */
  managedAgentId?: string

  /** Stable handle to the provider's native session.
   *  Stored only in the binding store; never in Task/Room event payload. */
  nativeSessionRef: NativeSessionRef

  /** Execution context identifiers for re-attach.
   *  Credentials, env, and live PTY handles are Orca-owned transport state. */
  runtimeRef: RuntimeRef | null

  isStudioOwned: boolean
}>

// ─── Transport reference types ─────────────────────────────────────────────────

/** Opaque handle to the provider-owned native session. */
export type NativeSessionRef =
  | { readonly key: 'session_id'; readonly value: string }
  | { readonly key: 'conversation_id'; readonly value: string }
  | { readonly key: 'file_path'; readonly value: string }

/** Opaque handle to the runtime execution context identifiers. */
export type RuntimeRef = Readonly<{
  worktreeId: string
  paneKey?: string
  tabId?: string
}>
