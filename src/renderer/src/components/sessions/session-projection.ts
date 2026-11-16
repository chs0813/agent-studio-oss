/**
 * Session projection — Phase 1C.
 *
 * Bridges the StudioSession business-persistence contract (shared/) to the
 * UnifiedSessionEntry UI projection consumed by the renderer.
 *
 * Responsibilities:
 * - Convert raw session-runtime and aiVault shapes to StudioSession[].
 * - Deduplicate sessions that appear in both sources (aiVault wins).
 * - Project StudioSession[] to UnifiedSessionEntry[] for the UI layer.
 * - Derive session grouping from StudioSession.mode + recencyProjection.
 *
 * NOT responsible for: starting real agents, writing Studio tasks, or
 * modifying the Orca orchestration DB.
 */
import type { RuntimeSystem } from '../../../../shared/session-runtime-types'
import type { AiVaultSetSessionArchivedArgs } from '../../../../shared/ai-vault-session-archive'
import type { StudioSession, StudioSessionBinding } from '../../../../shared/studio-session-types'
import type {
  GroupedSessions,
  SessionGroup,
  SessionResumability,
  UnifiedSessionEntry
} from './types'
export type { GroupedSessions }

// ─── Raw source containers ──────────────────────────────────────────────────────

/** Raw runtime entries before conversion to StudioSession. */
export type RuntimeSourceEntry = {
  nativeArchive?: AiVaultSetSessionArchivedArgs
  sessionId: string
  runId: string | null
  title: string | null
  cwd: string | null
  branch: string | null
  model: string | null
  createdAt: string | null
  modifiedAt: string | null
  messageCount: number
  totalTokens: number
  status: string | null
  system: RuntimeSystem
  agentId: string | null
  transport: string | null
  processId?: number | null
  processName?: string | null
  processCommand?: string | null
  paneKey?: string | null
  tabId?: string | null
  worktreeId?: string | null
}

// ─── Deduplication ─────────────────────────────────────────────────────────────

/**
 * Stable dedup key for a session: source + agent + sessionId.
 *
 * Why: provider session IDs are unique per agent+store but can collide across
 * agents or stores. Including the agent ensures aiVault sessions for different
 * agents with the same sessionId don't incorrectly deduplicate.
 */
export function dedupKey(entry: { source: string; agent: string; sessionId: string }): string {
  return `${entry.source}:${entry.agent}:${entry.sessionId}`
}

// ─── Resumability derivation ───────────────────────────────────────────────────

function deriveResumability(session: StudioSession): SessionResumability {
  const sig = session.recoverabilitySignal
  if (!sig || sig.kind === 'none') {
    return 'readonly'
  }
  switch (session.mode) {
    case 'running':
      return 'blocked'
    case 'external_discovered':
      if (!session.isConfirmed) {
        return 'readonly'
      }
      return 'resumable'
    case 'task_ephemeral':
      return 'blocked'
    case 'archived':
    case 'persistent':
      if (sig.kind === 'provider_session') {
        return sig.hasConversationTurns ? 'resumable' : 'readonly'
      }
      return sig.count > 0 ? 'recoverable' : 'readonly'
  }
}

// ─── UnifiedSessionEntry projection ────────────────────────────────────────────

/**
 * Project a StudioSession + optional binding to a UnifiedSessionEntry.
 *
 * The provider session ID, credentials, and env are never exposed to the UI.
 * The transport field carries only a human-readable runtimeRef string.
 */
export function projectStudioSession(
  session: StudioSession,
  binding: StudioSessionBinding | null
): UnifiedSessionEntry {
  // Provider references are available to the projection only through the
  // controlled binding. A session without a binding falls back to its Studio
  // UUID; it must never infer or persist a provider identifier.
  const nativeSessionId = binding?.nativeSessionRef.value ?? session.id

  const runtimeRef = binding?.runtimeRef ?? null
  const transportStr = runtimeRef
    ? `${runtimeRef.worktreeId}${runtimeRef.paneKey ? `:${runtimeRef.paneKey}` : ''}${runtimeRef.tabId ? `:${runtimeRef.tabId}` : ''}`
    : null

  // Phase 2A: canFocus requires an authoritative paneKey. Orca can resolve a
  // paneKey to its runtime handle in the main process; a tabId alone is only a
  // renderer surface identity and must not be treated as focusable.
  const focusSource =
    session.mode === 'running'
      ? 'running'
      : session.mode === 'persistent'
        ? 'persistent'
        : session.mode === 'external_discovered'
          ? 'external_discovered'
          : session.mode === 'archived'
            ? 'archived'
            : 'task_ephemeral'
  const canFocus = runtimeRef?.paneKey != null
  const paneKey = runtimeRef?.paneKey ?? null
  const tabId = runtimeRef?.tabId ?? null

  return {
    id: session.id,
    ...(binding?.managedAgentId ? { managedAgentId: binding.managedAgentId } : {}),
    source: session.sourceSystem === 'external' ? 'aiVault' : 'runtime',
    executionHostId: session.executionHostId,
    system: session.agent,
    sessionId: nativeSessionId,
    runId: null,
    title: session.title,
    cwd: session.cwd,
    branch: session.branch,
    model: session.model ?? null,
    createdAt: session.createdAt,
    modifiedAt: session.lastInteractionAt,
    messageCount: 0,
    totalTokens: 0,
    resumability: deriveResumability(session),
    running: session.mode === 'running',
    canResume: false,
    canFocus,
    focusSource,
    paneKey,
    tabId,
    pinned: session.isConfirmed,
    sourcePath:
      binding?.nativeSessionRef.key === 'file_path' ? binding.nativeSessionRef.value : null,
    transport: transportStr,
    resume: null
  }
}

// ─── Session grouping ──────────────────────────────────────────────────────────

/**
 * Classify a UnifiedSessionEntry into a SessionGroup using StudioSession semantics.
 *
 * Design — buckets are mutually exclusive at classify time, but the underlying
 * StudioSession retains orthogonal axes (recencyProjection + isConfirmed):
 * - 'running': mode === 'running' (entry.running=true). Absolute priority.
 * - 'longTerm': isConfirmed=true (user explicitly adopted this session).
 *   Pinned is dominant over recency — a 5-minute-old unconfirmed session is
 *   'recent'; a 30-day-old confirmed session is 'longTerm'.
 * - 'recent': not running, not confirmed, lastInteractionAt within 7 days.
 * - 'externalDiscovered': fallback for non-running, unconfirmed, age ≥ 7 days.
 *
 * task_ephemeral and archived: in Phase 1C, these are reserved groups that the
 * runtime scanner does not currently populate; entries would land in
 * 'externalDiscovered' unless the projection flags them directly.
 */
export function classifySessionGroup(entry: UnifiedSessionEntry): SessionGroup {
  if (entry.running) {
    return 'running'
  }
  if (entry.pinned) {
    // isConfirmed=true: user explicitly adopted this session — long-term view.
    return 'longTerm'
  }
  const age = entry.modifiedAt ? Date.now() - new Date(entry.modifiedAt).getTime() : Infinity
  if (age < 7 * 24 * 60 * 60 * 1000) {
    return 'recent'
  }
  return 'externalDiscovered'
}

// ─── Bulk projection ───────────────────────────────────────────────────────────

/**
 * Convert and deduplicate raw source entries to UnifiedSessionEntry[].
 *
 * Deduplication strategy: aiVault entries take priority over runtime entries
 * for the same agent+provider native reference pair. Runtime entries without an aiVault
 * match are included as-is. This preserves source/provenance evidence for all entries.
 *
 * Bindings are required: every aiVault entry must carry its binding so the
 * projection exposes nativeSessionRef and runtimeRef to the UI.
 *
 * @param aiVaultEntries - StudioSession[] converted via fromAiVaultSession
 * @param aiVaultBindings - Map of StudioSession.id → StudioSessionBinding for aiVault entries
 * @param runtimeEntries - Raw items from sessionRuntime.list
 * @param runtimeBindings - Map of `${system}:${sessionId}` → StudioSessionBinding (optional)
 */
export function projectSessions(
  aiVaultEntries: StudioSession[],
  aiVaultBindings: Map<string, StudioSessionBinding>,
  runtimeEntries: RuntimeSourceEntry[],
  runtimeBindings?: Map<string, StudioSessionBinding>
): UnifiedSessionEntry[] {
  // Native IDs are unique within an execution host, not across hosts.
  // The binding is the only place where the provider identifier is available.
  const seenViaAiVault = new Set<string>()
  const seenViaAiVaultPaneKeys = new Set<string>()
  for (const session of aiVaultEntries) {
    const binding = aiVaultBindings.get(session.id)
    if (binding) {
      seenViaAiVault.add(
        `${session.executionHostId}:${session.agent}:${binding.nativeSessionRef.value}`
      )
      if (binding.runtimeRef?.paneKey) {
        seenViaAiVaultPaneKeys.add(binding.runtimeRef.paneKey)
      }
    }
  }

  const result: UnifiedSessionEntry[] = []

  // aiVault sessions: always included (source of truth for session metadata).
  for (const session of aiVaultEntries) {
    const binding = aiVaultBindings.get(session.id) ?? null
    result.push(projectStudioSession(session, binding))
  }

  // Runtime entries: included only when no aiVault entry covers the same session.
  for (const rt of runtimeEntries) {
    if (
      seenViaAiVault.has(`local:${rt.system}:${rt.sessionId}`) ||
      (rt.paneKey != null && seenViaAiVaultPaneKeys.has(rt.paneKey))
    ) {
      continue
    }

    // Build a minimal StudioSession for runtime-only entries (orca source).
    const now = new Date().toISOString()
    const minimalSession: StudioSession = {
      id: crypto.randomUUID(),
      sourceSystem: 'orca',
      agent: rt.system,
      lifecycle: rt.status === 'running' ? 'active' : 'ended',
      mode: rt.status === 'running' ? 'running' : 'external_discovered',
      retentionTier: 'short',
      provenance: 'external_scan',
      lastInteractionAt: rt.modifiedAt ?? rt.createdAt ?? null,
      recoverabilitySignal: null,
      createdAt: rt.createdAt ?? null,
      updatedAt: now,
      isConfirmed: false,
      title: rt.title ?? null,
      cwd: rt.cwd ?? null,
      branch: rt.branch ?? null,
      executionHostId: 'local'
    }

    // Runtime discovery already provides the native session handle. Wrap it in
    // the same controlled envelope used by AiVault so the business object stays
    // provider-neutral while the UI projection retains a usable session ref.
    const binding =
      runtimeBindings?.get(`local:${rt.system}:${rt.sessionId}`) ??
      ({
        bindingId: `runtime-discovery:${rt.system}:${rt.sessionId}`,
        nativeSessionRef: { key: 'session_id', value: rt.sessionId },
        runtimeRef:
          rt.worktreeId != null
            ? {
                worktreeId: rt.worktreeId,
                ...(rt.paneKey ? { paneKey: rt.paneKey } : {}),
                ...(rt.tabId ? { tabId: rt.tabId } : {})
              }
            : null,
        isStudioOwned: false
      } satisfies StudioSessionBinding)
    result.push({
      ...projectStudioSession(minimalSession, binding),
      model: rt.model,
      ...(typeof rt.agentId === 'string' && rt.agentId.trim()
        ? { nativeAgentId: rt.agentId.trim() }
        : {}),
      ...(rt.nativeArchive ? { nativeArchive: rt.nativeArchive } : {})
    })
  }

  return result
}

// ─── Grouped sessions ──────────────────────────────────────────────────────────

export type GroupedProjection = GroupedSessions

/**
 * Sort entries within each group by modifiedAt DESC (newest first, nulls last).
 * Sorts in place to match how the caller uses it: `sortEntries(bucket)` with
 * no return-value capture.
 */
function sortEntries(entries: UnifiedSessionEntry[]): void {
  entries.sort((a, b) => {
    // null modifiedAt gets -1 so it sorts after any real timestamp (last).
    const aT = a.modifiedAt ? new Date(a.modifiedAt).getTime() : -1
    const bT = b.modifiedAt ? new Date(b.modifiedAt).getTime() : -1
    // DESC: newest first = larger timestamp first = bT - aT
    return bT - aT
  })
}

/**
 * Group projected UnifiedSessionEntry[] into SessionGroup buckets.
 * Each bucket is sorted by modifiedAt DESC.
 */
export function groupProjectedSessions(entries: UnifiedSessionEntry[]): GroupedSessions {
  const buckets: GroupedSessions = {
    running: [],
    recent: [],
    longTerm: [],
    taskEphemeral: [],
    externalDiscovered: [],
    archived: []
  }

  for (const entry of entries) {
    buckets[classifySessionGroup(entry)].push(entry)
  }

  for (const bucket of Object.values(buckets)) {
    sortEntries(bucket)
  }

  return buckets
}
