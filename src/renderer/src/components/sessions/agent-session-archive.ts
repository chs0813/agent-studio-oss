import type { UnifiedSessionEntry } from './types'
import type { AiVaultSetSessionArchivedArgs } from '../../../../shared/ai-vault-session-archive'

const STORAGE_KEY = 'orca.agent-session-archive.v1'

export function isAgentSessionArchived(
  session: UnifiedSessionEntry,
  localHiddenIds: ReadonlySet<string>
): boolean {
  return (
    localHiddenIds.has(agentSessionArchiveKey(session)) ||
    (!session.running &&
      (session.resume?.providerArchived === true || session.nativeArchive?.archived === true))
  )
}

/** Runtime discovery and transcript history address the same native archive owner. */
export function agentSessionNativeArchive(
  session: UnifiedSessionEntry
): AiVaultSetSessionArchivedArgs | null {
  if (session.nativeArchive) {
    return session.nativeArchive
  }
  const source = session.resume
  if (!source || source.filePath.startsWith('\\\\')) {
    return null
  }
  const common = {
    sessionId: source.sessionId,
    filePath: source.filePath,
    executionHostId: source.executionHostId,
    archived: source.providerArchived === true
  }
  if (
    source.agent === 'codex' &&
    source.codexHome &&
    !source.codexHome.startsWith('\\\\') &&
    (source.executionHostId === 'local' || source.providerArchiveAvailable === true)
  ) {
    return { ...common, agent: 'codex', codexHome: source.codexHome }
  }
  return (source.agent === 'openclaw' || source.agent === 'hermes') &&
    source.providerArchiveAvailable === true
    ? { ...common, agent: source.agent }
    : null
}

export function agentSessionArchiveKey(session: UnifiedSessionEntry): string {
  const executionHostId = session.executionHostId ?? session.resume?.executionHostId ?? 'unknown'
  // Keep existing local archive choices valid while isolating identical ids on remote/runtime hosts.
  return executionHostId === 'local'
    ? `${session.system}:${session.sessionId}`
    : `${session.system}:${executionHostId}:${session.sessionId}`
}

/**
 * Reads the archive an earlier build kept in browser storage, once, so it can move to the main
 * process; it is cleared after the move.
 */
export function loadLegacyArchivedAgentSessions(): string[] {
  if (typeof window === 'undefined') {
    return []
  }
  try {
    const value = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? '[]')
    return Array.isArray(value)
      ? value.filter((item): item is string => typeof item === 'string')
      : []
  } catch {
    return []
  }
}

export function clearLegacyArchivedAgentSessions(): void {
  try {
    window.localStorage.removeItem(STORAGE_KEY)
  } catch {
    // Nothing to clear when browser storage is unavailable.
  }
}
