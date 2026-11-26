/**
 * Type declarations for the session-runtime IPC contract.
 *
 * These mirror the public shape of @agent-studio/session-runtime so the
 * main process IPC handler and renderer preload bridge share one source of
 * truth for the wire format.
 */

import type { AiVaultSetSessionArchivedArgs } from './ai-vault-session-archive'

export const RUNTIME_SYSTEMS = [
  'claude',
  'hermes',
  'openclaw',
  'codex',
  'grok',
  'workbuddy',
  'antigravity',
  'opencode'
] as const
export type RuntimeSystem = (typeof RUNTIME_SYSTEMS)[number]

export const RUNTIME_SYSTEM_LABELS: Record<RuntimeSystem, string> = {
  claude: 'Claude',
  hermes: 'Hermes',
  openclaw: 'OpenClaw',
  codex: 'Codex',
  grok: 'Grok',
  workbuddy: 'WorkBuddy',
  antigravity: 'Antigravity',
  opencode: 'OpenCode'
}

export function isRuntimeSystem(value: unknown): value is RuntimeSystem {
  return RUNTIME_SYSTEMS.some((system) => system === value)
}

export type RuntimeCapabilityStatus =
  | 'implementation_verified'
  | 'blocked_with_trigger'
  | 'unsupported_with_evidence'
  | 'unknown'

/** Read-only session summary surfaced in the unified list pane. */
export type RuntimeSessionSummary = {
  ok: boolean
  run_id: string | null
  session_id: string | null
  system: RuntimeSystem | null
  agent_id: string | null
  transport: string | null
  capability_status: RuntimeCapabilityStatus
  correlation_id: string
  // Additional adapter-level fields
  runtime?: string | null
  // Session list items may carry metadata
  sessions?: RuntimeSessionItem[]
  /** A provider snapshot replaces cached rows, including removed/archived records. */
  list_mode?: 'snapshot'
  identities?: RuntimeIdentity[]
  // Blocked/error details
  error?: string | null
  unblock_trigger?: string | null
  evidence?: string[]
}

export type RuntimeSessionItem = {
  session_id: string
  nativeArchive?: AiVaultSetSessionArchivedArgs
  run_id?: string | null
  title?: string | null
  cwd?: string | null
  branch?: string | null
  model?: string | null
  created_at?: string | null
  modified_at?: string | null
  message_count?: number
  total_tokens?: number
  status?: string | null
  /** Live process-instance metadata for systems without named agents. */
  process_id?: number | null
  process_name?: string | null
  process_command?: string | null
  pane_key?: string | null
  tab_id?: string | null
  worktree_id?: string | null
  [key: string]: unknown
}

export type RuntimeIdentity = {
  system: RuntimeSystem
  agent_id: string | null
  transport: string | null
  registry_identity?: {
    key?: string | null
    source?: string | null
    workspace_path?: string | null
    config_root?: string | null
    transcript_path?: string | null
  } | null
}

export type RuntimeCapabilities = Record<
  RuntimeSystem,
  {
    status: RuntimeCapabilityStatus
    capabilities: string[]
    transport: string[]
    acp: boolean
    native: boolean
    evidence: string[]
    unblock_trigger: string | null
  }
>

export type RuntimeListParams = {
  limit?: number
  cursor?: string
  since?: string
  agent_id?: string
}

export type RuntimeDiscoverParams = {
  limit?: number
}

/**
 * Phase 2A: Focus/Open a session from the unified session list.
 *
 * Maps a session entry (source + runtimeRef) to a live PTY handle and calls
 * runtime.focusTerminal so Orca reveals + focuses the pane.
 */
export type SessionFocusParams = {
  /** The session mode derived from StudioSession.mode — drives focus strategy. */
  source: 'running' | 'persistent' | 'external_discovered' | 'archived' | 'task_ephemeral'
  /** Provider system that owns sessionId. Required for exact live-pane identity checks. */
  system: RuntimeSystem
  /**
   * PaneKey of a running session's live PTY.
   * Required when source === 'running'; used as the focus handle directly.
   */
  paneKey?: string
  /**
   * TabId of a previously-open session's terminal tab. Informational only in
   * Phase 2A; it is not accepted as a runtime focus handle.
   */
  tabId?: string
  /** Provider-owned session identifier that must still be bound to paneKey. */
  sessionId: string
}

export type SessionFocusResult =
  | {
      ok: true
      handle: string
      tabId: string
      worktreeId: string
    }
  | {
      ok: false
      error: string
      message: string
      unblockTrigger: string
    }

export type SessionRuntimeApi = {
  /** Discover all registered system identities. */
  discover(params?: RuntimeDiscoverParams): Promise<RuntimeSessionSummary>
  /** List sessions for a specific system. */
  list(system: RuntimeSystem, params?: RuntimeListParams): Promise<RuntimeSessionSummary>
  /** Per-system capability contract. */
  capabilities(): Promise<RuntimeCapabilities>
  /** List all registered systems. */
  systems(): Promise<readonly string[]>
}
