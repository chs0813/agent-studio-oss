import type { RuntimeCapabilities, RuntimeSystem } from '../../../../shared/session-runtime-types'
import type { AiVaultSession } from '../../../../shared/ai-vault-types'
import type { AiVaultSetSessionArchivedArgs } from '../../../../shared/ai-vault-session-archive'
import type { StudioSession, StudioSessionBinding } from '../../../../shared/studio-session-types'

export type { RuntimeCapabilities, RuntimeSystem }
export type { AiVaultSession }
export type { StudioSession, StudioSessionBinding }

/**
 * Mapping from StudioSession.sourceSystem to the session-runtime bridge source.
 * 'studio' → 'runtime' (Studio-managed persistent sessions)
 * 'orca'    → 'runtime' (Orca-owned sessions surfaced by sessionRuntime.list)
 * 'external' → 'aiVault' (scanned sessions from provider stores)
 */
export type StudioSessionSource = 'runtime' | 'aiVault'

/** Resumability state for the unified session list — derived from StudioSession contract. */
export type SessionResumability = 'resumable' | 'recoverable' | 'readonly' | 'blocked' | 'unknown'

/**
 * Unified session list item — the UI projection of StudioSession + binding.
 *
 * Producer side (use-unified-sessions) uses this as the sole type boundary.
 * The StudioSession contract is the authoritative data source; this shape is
 * what the renderer UI consumes.
 *
 * Key design decisions:
 * - transport carries only the runtimeRef from StudioSessionBinding; provider
 *   session IDs and credentials are never exposed to the UI.
 * - resumability is derived from StudioSession.recoverabilitySignal.
 * - pinned maps to isConfirmed (external_discovered must be confirmed before use).
 * - canResume is false for all discovered sessions (read-only view per Phase 1C scope).
 */
export type UnifiedSessionEntry = {
  nativeArchive?: AiVaultSetSessionArchivedArgs
  /** Stable id for keying the list item — StudioSession.id. */
  id: string
  /** Studio-owned Agent identity, when this entry is attached to a managed Agent. */
  managedAgentId?: string
  /** Original provider Agent identity; kept separate from its conversation ID. */
  nativeAgentId?: string
  /** Which bridge surfaced this entry. */
  source: StudioSessionSource
  /** Execution namespace used to keep identical provider session ids isolated by host. */
  executionHostId?: StudioSession['executionHostId']
  /** The system/agent name — StudioSession.agent. */
  system: string
  /** Provider session ID from binding.nativeSessionRef, if available. */
  sessionId: string
  /** Studio-owned studio session id for runtime reference. */
  runId: string | null
  /** Human-readable title. Falls back to sessionId truncated. */
  title: string | null
  /** Working directory of the session, if known. */
  cwd: string | null
  /** Git branch, if known. */
  branch: string | null
  /** LLM model used, if known. */
  model: string | null
  createdAt: string | null
  modifiedAt: string | null
  messageCount: number
  totalTokens: number
  resumability: SessionResumability
  /** Whether the session has a live run in progress. */
  running: boolean
  /** Always false in Phase 1C — read-only view, no task start from Orca pane. */
  canResume: boolean
  /**
   * Phase 2A: whether this session can be focused via sessionRuntime.focus.
   * True when paneKey is available from binding.runtimeRef and the main
   * process can resolve it to a live runtime handle.
   */
  canFocus: boolean
  /**
   * Phase 2A: the session source string passed to sessionRuntime.focus.
   * Derives from StudioSession.mode (running → 'running', etc.).
   */
  focusSource: 'running' | 'persistent' | 'external_discovered' | 'archived' | 'task_ephemeral'
  /**
   * Phase 2A: paneKey from StudioSessionBinding.runtimeRef — the renderer-safe
   * pane identity, resolved to a live PTY handle by the main process.
   * Required when canFocus === true.
   */
  paneKey: string | null
  /**
   * Phase 2A: tabId from StudioSessionBinding.runtimeRef. Informational only
   * until Orca exposes an authoritative tab-to-runtime-handle resolver.
   */
  tabId: string | null
  /** Maps to StudioSession.isConfirmed — user confirmed adoption of external_discovered. */
  pinned: boolean
  /** Source path from binding.nativeSessionRef (file_path variant), if available. */
  sourcePath: string | null
  /**
   * RuntimeRef stringification from StudioSessionBinding.runtimeRef.
   * Provider session IDs, credentials, and env are never exposed here.
   */
  transport: string | null
  /** Controlled resume metadata for an external transcript. */
  resume?: {
    agent: AiVaultSession['agent']
    sessionId: string
    messageCount: number
    cwd: string | null
    codexHome: string | null
    executionHostId: AiVaultSession['executionHostId']
    executionHostPlatform?: NodeJS.Platform | null
    resumeCommand: string
    filePath: string
    providerArchived?: boolean
    providerArchiveAvailable?: boolean
  } | null
}

/**
 * Grouping buckets for the session list.
 *
 * Aligns with StudioSession.mode + recencyProjection:
 * - running: mode === 'running'
 * - recent: persistent/archived modes with recencyProjection === 'recent'
 * - longTerm: persistent/archived modes with isConfirmed=true (pinned by user)
 * - taskEphemeral: mode === 'task_ephemeral'
 * - externalDiscovered: mode === 'external_discovered' (unconfirmed = read-only)
 * - archived: mode === 'archived'
 */
export type SessionGroup =
  | 'running'
  | 'recent'
  | 'longTerm'
  | 'taskEphemeral'
  | 'externalDiscovered'
  | 'archived'

export const SESSION_GROUP_ORDER: SessionGroup[] = [
  'running',
  'recent',
  'longTerm',
  'taskEphemeral',
  'externalDiscovered',
  'archived'
]

export const SESSION_GROUP_LABELS: Record<SessionGroup, string> = {
  running: 'Running',
  recent: 'Recent',
  longTerm: 'Long-term',
  taskEphemeral: 'Temporary',
  externalDiscovered: 'External',
  archived: 'Archived'
}

/** Sort options for the session list. */
export type SessionSortKey = 'modifiedAt' | 'createdAt' | 'title' | 'messageCount'

export type SessionSortDir = 'asc' | 'desc'

export type SessionListOptions = {
  query: string
  sortKey: SessionSortKey
  sortDir: SessionSortDir
  hideTemporary: boolean
  selectedSystem: RuntimeSystem | 'all'
}

/** Grouped session buckets returned by useUnifiedSessions.applyOptions. */
export type GroupedSessions = Record<SessionGroup, UnifiedSessionEntry[]>
