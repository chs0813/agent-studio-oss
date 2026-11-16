import type { RuntimeSystem } from '../../../../shared/session-runtime-types'
import { isRuntimeSystem } from '../../../../shared/session-runtime-types'
import type { UnifiedSessionEntry } from './types'

export const SESSION_SNAPSHOT_CACHE_KEY = 'orca.agent-session-snapshots.v1'
const SESSION_SNAPSHOT_CACHE_VERSION = 1
const MAX_PERSISTED_ENTRIES_PER_SYSTEM = 1000

type SnapshotKey = RuntimeSystem | 'all'

export type SessionSnapshot = {
  entries: UnifiedSessionEntry[]
  lastRefreshed: Date
}

export type SessionSnapshotStorage = Pick<Storage, 'getItem' | 'setItem'>

type PersistedSnapshot = {
  entries: UnifiedSessionEntry[]
  lastRefreshed: string
}

type PersistedCache = {
  version: number
  snapshots: Partial<Record<SnapshotKey, PersistedSnapshot>>
}

function getDefaultStorage(): SessionSnapshotStorage | null {
  if (typeof window === 'undefined') {
    return null
  }
  try {
    return window.localStorage
  } catch {
    return null
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function isUnifiedSessionEntry(value: unknown): value is UnifiedSessionEntry {
  return (
    isRecord(value) &&
    typeof value.id === 'string' &&
    typeof value.system === 'string' &&
    typeof value.sessionId === 'string'
  )
}

function isSnapshotKey(value: string): value is SnapshotKey {
  return value === 'all' || isRuntimeSystem(value)
}

export function readSessionSnapshots(
  storage: SessionSnapshotStorage | null = getDefaultStorage()
): Map<SnapshotKey, SessionSnapshot> {
  const snapshots = new Map<SnapshotKey, SessionSnapshot>()
  if (!storage) {
    return snapshots
  }

  try {
    const raw = storage.getItem(SESSION_SNAPSHOT_CACHE_KEY)
    if (!raw) {
      return snapshots
    }
    const parsed: unknown = JSON.parse(raw)
    if (
      !isRecord(parsed) ||
      parsed.version !== SESSION_SNAPSHOT_CACHE_VERSION ||
      !isRecord(parsed.snapshots)
    ) {
      return snapshots
    }

    for (const [key, rawSnapshot] of Object.entries(parsed.snapshots)) {
      if (!isSnapshotKey(key) || !isRecord(rawSnapshot)) {
        continue
      }
      const lastRefreshed = new Date(
        typeof rawSnapshot.lastRefreshed === 'string' ? rawSnapshot.lastRefreshed : Number.NaN
      )
      const entries = Array.isArray(rawSnapshot.entries)
        ? rawSnapshot.entries.filter(isUnifiedSessionEntry)
        : []
      if (Number.isNaN(lastRefreshed.getTime()) || entries.length === 0) {
        continue
      }
      snapshots.set(key, { entries, lastRefreshed })
    }
  } catch {
    // A stale or quota-truncated cache must never prevent the session pane from loading live data.
  }

  return snapshots
}

export function writeSessionSnapshots(
  snapshots: ReadonlyMap<SnapshotKey, SessionSnapshot>,
  storage: SessionSnapshotStorage | null = getDefaultStorage()
): void {
  if (!storage) {
    return
  }

  const persisted: PersistedCache = {
    version: SESSION_SNAPSHOT_CACHE_VERSION,
    snapshots: {}
  }
  for (const [key, snapshot] of snapshots) {
    persisted.snapshots[key] = {
      entries: snapshot.entries.slice(0, MAX_PERSISTED_ENTRIES_PER_SYSTEM),
      lastRefreshed: snapshot.lastRefreshed.toISOString()
    }
  }

  try {
    storage.setItem(SESSION_SNAPSHOT_CACHE_KEY, JSON.stringify(persisted))
  } catch {
    // Persistence is an optimization; in-memory and live scan behavior remain authoritative.
  }
}
