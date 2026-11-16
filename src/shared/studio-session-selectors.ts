/**
 * StudioSession pure selector functions — Phase 1A revised.
 *
 * Data volume in any group is a weak signal — callers must not assume size bounds.
 */
import type { AiVaultAgent, AiVaultAgent as AVA, AiVaultSession } from './ai-vault-types'
import type { AgentStatusEntry } from './agent-status-types'
import type { SleepingAgentSessionRecord } from './agent-session-resume'
import {
  RECENCY_THRESHOLD_DAYS,
  STUDIO_SESSION_RETENTION_MS,
  type StudioSession,
  type StudioSessionRecencyProjection,
  type StudioSessionBinding,
  type StudioSessionRecoverabilitySignal
} from './studio-session-types'

// ─── Sort helper ───────────────────────────────────────────────────────────────

const byRecency = (a: StudioSession, b: StudioSession): number => {
  const aTime = a.lastInteractionAt ? Date.parse(a.lastInteractionAt) : 0
  const bTime = b.lastInteractionAt ? Date.parse(b.lastInteractionAt) : 0
  return bTime - aTime
}

// ─── Recency projection ────────────────────────────────────────────────────────

const DEFAULT_RECENCY_WINDOW_MS = RECENCY_THRESHOLD_DAYS * 24 * 60 * 60 * 1000

export function computeRecencyProjection(
  session: StudioSession,
  windowMs = DEFAULT_RECENCY_WINDOW_MS
): StudioSessionRecencyProjection {
  const now = Date.now()
  const lastAt = session.lastInteractionAt ? Date.parse(session.lastInteractionAt) : 0
  const ageMs = now - lastAt

  if (ageMs <= windowMs) {
    return 'recent'
  }
  if (ageMs <= windowMs * 3) {
    return 'stale'
  }
  // pending_archive: within 7 days of retention expiry
  const retentionMs = STUDIO_SESSION_RETENTION_MS[session.retentionTier]
  if (retentionMs !== null && lastAt + retentionMs - now < 7 * 24 * 60 * 60 * 1000) {
    return 'pending_archive'
  }
  return 'expiring_soon'
}

// ─── Partition by mode ────────────────────────────────────────────────────────

export type StudioSessionModeGroups = {
  persistent: StudioSession[]
  running: StudioSession[]
  taskEphemeral: StudioSession[]
  externalDiscovered: StudioSession[]
  archived: StudioSession[]
}

/** Partition sessions into mode groups, each sorted by lastInteractionAt DESC. */
export function partitionSessionsByMode(
  sessions: readonly StudioSession[]
): StudioSessionModeGroups {
  const groups: StudioSessionModeGroups = {
    persistent: [],
    running: [],
    taskEphemeral: [],
    externalDiscovered: [],
    archived: []
  }
  for (const session of sessions) {
    switch (session.mode) {
      case 'persistent':
        groups.persistent.push(session)
        break
      case 'running':
        groups.running.push(session)
        break
      case 'task_ephemeral':
        groups.taskEphemeral.push(session)
        break
      case 'external_discovered':
        groups.externalDiscovered.push(session)
        break
      case 'archived':
        groups.archived.push(session)
        break
    }
  }
  for (const group of Object.values(groups) as StudioSession[][]) {
    group.sort(byRecency)
  }
  return groups
}

// ─── Group by agent ──────────────────────────────────────────────────────────

export type StudioSessionAgentGroups = Record<AVA, StudioSession[]>

/** Group sessions by agent, each group sorted by lastInteractionAt DESC. */
export function groupSessionsByAgent(sessions: readonly StudioSession[]): StudioSessionAgentGroups {
  const groups = Object.create(null) as Record<string, StudioSession[]>
  for (const session of sessions) {
    const list = groups[session.agent] ?? []
    list.push(session)
    groups[session.agent] = list
  }
  for (const list of Object.values(groups) as StudioSession[][]) {
    list.sort(byRecency)
  }
  return groups as StudioSessionAgentGroups
}

// ─── Individual selectors ─────────────────────────────────────────────────────

/** Sessions in a running or active state suitable for the "Running" sidebar section. */
export function selectRunningSessions(sessions: readonly StudioSession[]): StudioSession[] {
  return sessions
    .filter((s) => s.mode === 'running' || (s.mode === 'persistent' && s.lifecycle === 'active'))
    .sort(byRecency)
}

/** Persistent-mode sessions (long-running studio-managed conversations). */
export function selectPersistentSessions(sessions: readonly StudioSession[]): StudioSession[] {
  return sessions.filter((s) => s.mode === 'persistent').sort(byRecency)
}

/**
 * Ended sessions within the recency window.
 * Includes all modes — a persistent session that ended is still "recent".
 */
export function selectRecentSessions(
  sessions: readonly StudioSession[],
  thresholdDays = RECENCY_THRESHOLD_DAYS
): StudioSession[] {
  const cutoff = Date.now() - thresholdDays * 24 * 60 * 60 * 1000
  return sessions
    .filter((s) => {
      if (s.lifecycle !== 'ended' || !s.lastInteractionAt) {
        return false
      }
      return Date.parse(s.lastInteractionAt) >= cutoff
    })
    .sort(byRecency)
}

/** Task-ephemeral sessions — auto-discarded when the parent task completes. */
export function selectTaskEphemeralSessions(sessions: readonly StudioSession[]): StudioSession[] {
  return sessions.filter((s) => s.mode === 'task_ephemeral').sort(byRecency)
}

/** External-discovered sessions — read-only until explicitly promoted. */
export function selectExternalDiscoveredSessions(
  sessions: readonly StudioSession[]
): StudioSession[] {
  return sessions.filter((s) => s.mode === 'external_discovered').sort(byRecency)
}

/** Archived sessions — kept for audit trail. */
export function selectArchivedSessions(sessions: readonly StudioSession[]): StudioSession[] {
  return sessions.filter((s) => s.mode === 'archived').sort(byRecency)
}

/**
 * Sessions offered for resume: non-deleted (archived/cancelled/recovery_required are
 * still observable), non-terminated end-states, with recoverable content.
 * Archived and cancelled sessions remain observable for resume from the archive view.
 */
export function selectResumableSessions(sessions: readonly StudioSession[]): StudioSession[] {
  return sessions
    .filter((s) => {
      if (s.lifecycle === 'recovery_required') {
        return false
      }
      if (s.recoverabilitySignal?.kind === 'none') {
        return false
      }
      return true
    })
    .sort(byRecency)
}

// ─── Promotion / archive predicates ────────────────────────────────────────────

/** True when the user must explicitly confirm before Studio adopts this session. */
export function requiresExplicitPromotion(session: StudioSession): boolean {
  return session.mode === 'external_discovered' && !session.isConfirmed
}

/** True when this session can be promoted from external_discovered to persistent. */
export function canPromote(session: StudioSession): boolean {
  return (
    session.sourceSystem === 'external' &&
    session.mode === 'external_discovered' &&
    session.lifecycle !== 'archived' &&
    session.lifecycle !== 'cancelled'
  )
}

/** True when this session can be explicitly archived by the user. */
export function canArchive(session: StudioSession): boolean {
  return (
    session.mode !== 'archived' &&
    session.lifecycle !== 'cancelled' &&
    session.lifecycle !== 'recovery_required'
  )
}

// ─── Conversion from existing types ───────────────────────────────────────────

/**
 * Build a StudioSession business-persistence object from an AiVaultSession.
 * Result is read-only, external_discovered, unconfirmed — requires explicit promote.
 * Companion: buildBindingFromAiVaultSession() creates the binding.
 */
export function fromAiVaultSession(
  vaultSession: AiVaultSession,
  options: { now?: string } = {}
): StudioSession {
  const now = options.now ?? new Date().toISOString()
  const hasConversationTurns =
    vaultSession.messageCount > 0 ||
    vaultSession.previewMessages.some((m) => m.role === 'user' || m.role === 'assistant')

  const recoverableSignal: StudioSessionRecoverabilitySignal = hasConversationTurns
    ? { kind: 'provider_session', hasConversationTurns: true }
    : vaultSession.subagentTranscriptCount > 0
      ? { kind: 'subagent_transcript', count: vaultSession.subagentTranscriptCount }
      : vaultSession.queuedMessageCount > 0
        ? { kind: 'queued_message', count: vaultSession.queuedMessageCount }
        : { kind: 'none' }

  return {
    id: crypto.randomUUID(),
    sourceSystem: 'external',
    agent: vaultSession.agent,
    lifecycle: 'active',
    mode: 'external_discovered',
    retentionTier: 'short',
    provenance: 'external_scan',
    lastInteractionAt: vaultSession.updatedAt ?? vaultSession.createdAt ?? null,
    recoverabilitySignal: recoverableSignal,
    createdAt: vaultSession.createdAt ?? null,
    updatedAt: now,
    isConfirmed: false,
    title: vaultSession.title,
    cwd: vaultSession.cwd,
    branch: vaultSession.branch,
    model: vaultSession.model,
    executionHostId: vaultSession.executionHostId
  }
}

/**
 * Build a StudioSession from a SleepingAgentSessionRecord (Orca-owned transport).
 * Result is a read-only projection — Studio does not own the lifecycle.
 * Companion: buildBindingFromOrcaSession() creates the binding.
 */
export function fromOrcaSleepingSession(
  record: SleepingAgentSessionRecord,
  options: { now?: string } = {}
): StudioSession {
  const now = options.now ?? new Date().toISOString()
  return {
    id: crypto.randomUUID(),
    sourceSystem: 'orca',
    agent: record.agent as AiVaultAgent,
    lifecycle: record.origin === 'worktree-sleep' ? 'sleeping' : 'active',
    mode: 'running',
    retentionTier: 'session',
    provenance: 'studio_launch',
    lastInteractionAt:
      record.lastAssistantMessage != null ? now : new Date(record.updatedAt).toISOString(),
    recoverabilitySignal:
      record.state === 'working'
        ? { kind: 'provider_session', hasConversationTurns: true }
        : { kind: 'none' },
    createdAt: null,
    updatedAt: now,
    isConfirmed: true,
    title: record.terminalTitle ?? null,
    cwd: null,
    branch: null,
    executionHostId: 'local'
  }
}

// ─── Binding builders ─────────────────────────────────────────────────────────

/** Build a binding from an AiVaultSession. Companion to fromAiVaultSession(). */
export function buildBindingFromAiVaultSession(
  vaultSession: AiVaultSession,
  options: { managedAgentId?: string } = {}
): StudioSessionBinding {
  return {
    bindingId: crypto.randomUUID(),
    ...(options.managedAgentId ? { managedAgentId: options.managedAgentId } : {}),
    nativeSessionRef: { key: 'session_id', value: vaultSession.sessionId },
    runtimeRef: null,
    isStudioOwned: false
  }
}

/**
 * Build the live transport binding reported by Orca's hook/status store.
 * The provider session id joins to aiVault; paneKey and worktreeId are the
 * renderer-safe coordinates that main resolves to a live PTY handle.
 */
export function buildBindingFromLiveAgentStatus(
  entry: Pick<AgentStatusEntry, 'paneKey' | 'tabId' | 'worktreeId' | 'providerSession'>,
  options: { managedAgentId?: string } = {}
): StudioSessionBinding | null {
  const providerSession = entry.providerSession
  if (!providerSession?.id || !entry.paneKey || !entry.worktreeId) {
    return null
  }

  return {
    bindingId: `live:${entry.paneKey}:${providerSession.key}:${providerSession.id}`,
    ...(options.managedAgentId ? { managedAgentId: options.managedAgentId } : {}),
    nativeSessionRef: { key: providerSession.key, value: providerSession.id },
    runtimeRef: {
      worktreeId: entry.worktreeId,
      paneKey: entry.paneKey,
      ...(entry.tabId ? { tabId: entry.tabId } : {})
    },
    isStudioOwned: false
  }
}

/** Build a binding from an Orca SleepingAgentSessionRecord. Companion to fromOrcaSleepingSession(). */
export function buildBindingFromOrcaSession(
  record: SleepingAgentSessionRecord
): StudioSessionBinding {
  return {
    bindingId: crypto.randomUUID(),
    nativeSessionRef: { key: record.providerSession.key, value: record.providerSession.id },
    runtimeRef:
      record.paneKey || record.tabId
        ? { worktreeId: record.worktreeId, paneKey: record.paneKey, tabId: record.tabId }
        : { worktreeId: record.worktreeId },
    isStudioOwned: false
  }
}
