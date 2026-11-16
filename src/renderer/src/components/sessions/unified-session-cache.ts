import type { RuntimeSystem } from '../../../../shared/session-runtime-types'
import type { RuntimeSourceEntry } from './session-projection'
import {
  AI_VAULT_FULL_RECONCILE_INTERVAL_MS,
  aiVaultCacheKey,
  aiVaultFingerprint,
  type CachedAiVaultSession
} from './ai-vault-session-cache'
import {
  readSessionSnapshots,
  writeSessionSnapshots,
  type SessionSnapshot
} from './session-snapshot-cache'

export const REFRESH_INTERVAL_MS = 30_000
// The directory is a projection, not a prerequisite for opening the workspace.
// A slow local transcript scan must not leave the entire page in a perpetual
// loading state; the next regular refresh can reconcile a late source result.
export const RUNTIME_LIST_TIMEOUT_MS = 5_000
export const SHARED_AI_VAULT_REFRESH_INTERVAL_MS = 30_000
export const sharedRuntimeEntriesBySystem = new Map<RuntimeSystem, RuntimeSourceEntry[]>()
export const sharedRuntimeWatermarkBySystem = new Map<RuntimeSystem, string>()
export const sharedAiVaultCache = new Map<string, Map<string, CachedAiVaultSession>>()
export const sharedSessionSnapshots = new Map<RuntimeSystem | 'all', SessionSnapshot>()
export const sharedAiVaultRefreshByScope = new Map<
  RuntimeSystem | 'all',
  { watermark: string | null; lastFullReconcile: number }
>()
export const sharedAiVaultLastFetchBySystem = new Map<RuntimeSystem, number>()

let persistedSnapshotsHydrated = false

export function getSharedSessionSnapshot(key: RuntimeSystem | 'all'): SessionSnapshot | undefined {
  if (!persistedSnapshotsHydrated) {
    for (const [snapshotKey, snapshot] of readSessionSnapshots()) {
      sharedSessionSnapshots.set(snapshotKey, snapshot)
    }
    persistedSnapshotsHydrated = true
  }
  return sharedSessionSnapshots.get(key)
}

export function persistSharedSessionSnapshots(): void {
  writeSessionSnapshots(sharedSessionSnapshots)
}

export { AI_VAULT_FULL_RECONCILE_INTERVAL_MS, aiVaultCacheKey, aiVaultFingerprint }
