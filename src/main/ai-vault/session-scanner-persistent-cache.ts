import { chmod, mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { AiVaultSession } from '../../shared/ai-vault-types'

export type PersistedSessionParseCacheEntry = {
  path: string
  mtimeMs: number
  sizeBytes: number | null
  platform: NodeJS.Platform
  session: AiVaultSession | null
}

type PersistedSessionParseCache = {
  version: 1
  entries: PersistedSessionParseCacheEntry[]
}

let persistencePath: string | null = null
let persistenceLoaded = false
let persistenceLoadPromise: Promise<PersistedSessionParseCacheEntry[]> | null = null
let persistenceTimer: ReturnType<typeof setTimeout> | null = null
let persistenceWriteChain = Promise.resolve()
let snapshotFactory: (() => PersistedSessionParseCacheEntry[]) | null = null

export function configureSessionParseCachePersistence(path: string): void {
  if (persistencePath === path && persistenceLoaded) {
    return
  }
  clearPersistenceTimer()
  persistencePath = path
  persistenceLoaded = false
  persistenceLoadPromise = null
}

export function resetSessionParsePersistenceMemoryForTests(): void {
  clearPersistenceTimer()
  persistenceLoaded = false
  persistenceLoadPromise = null
  snapshotFactory = null
}

export function resetSessionParsePersistenceForTests(): void {
  resetSessionParsePersistenceMemoryForTests()
  persistencePath = null
  persistenceWriteChain = Promise.resolve()
}

export async function loadSessionParseCacheSnapshot(
  maxEntries: number
): Promise<PersistedSessionParseCacheEntry[]> {
  if (persistenceLoaded || !persistencePath) {
    return []
  }
  if (!persistenceLoadPromise) {
    persistenceLoadPromise = readPersistenceSnapshot()
  }
  const entries = await persistenceLoadPromise
  persistenceLoaded = true
  persistenceLoadPromise = null
  return entries.slice(-maxEntries)
}

async function readPersistenceSnapshot(): Promise<PersistedSessionParseCacheEntry[]> {
  const targetPath = persistencePath
  if (!targetPath) {
    return []
  }
  try {
    const parsed = JSON.parse(await readFile(targetPath, 'utf8')) as unknown
    return isPersistedSessionParseCache(parsed) ? parsed.entries : []
  } catch {
    // Missing, stale or partially written snapshots are optional. Native
    // transcripts remain authoritative and produce a fresh cache.
    return []
  }
}

export function scheduleSessionParseCacheSnapshot(
  getSnapshot: () => PersistedSessionParseCacheEntry[]
): void {
  if (!persistencePath) {
    return
  }
  snapshotFactory = getSnapshot
  clearPersistenceTimer()
  persistenceTimer = setTimeout(() => {
    persistenceTimer = null
    void enqueuePersistenceWrite().catch(() => undefined)
  }, 2_000)
  persistenceTimer.unref?.()
}

export async function flushSessionParseCacheSnapshotForTests(): Promise<void> {
  clearPersistenceTimer()
  await enqueuePersistenceWrite()
}

function clearPersistenceTimer(): void {
  if (persistenceTimer) {
    clearTimeout(persistenceTimer)
    persistenceTimer = null
  }
}

function enqueuePersistenceWrite(): Promise<void> {
  if (!persistencePath || !snapshotFactory) {
    return persistenceWriteChain
  }
  persistenceWriteChain = persistenceWriteChain
    .catch(() => undefined)
    .then(() => writePersistenceSnapshot())
  return persistenceWriteChain
}

async function writePersistenceSnapshot(): Promise<void> {
  const targetPath = persistencePath
  const getSnapshot = snapshotFactory
  if (!targetPath || !getSnapshot) {
    return
  }
  const payload: PersistedSessionParseCache = { version: 1, entries: getSnapshot() }
  const temporaryPath = `${targetPath}.tmp-${process.pid}`
  await mkdir(dirname(targetPath), { recursive: true, mode: 0o700 })
  await writeFile(temporaryPath, JSON.stringify(payload), { encoding: 'utf8', mode: 0o600 })
  await rename(temporaryPath, targetPath)
  await chmod(targetPath, 0o600)
}

function isPersistedSessionParseCache(value: unknown): value is PersistedSessionParseCache {
  if (!value || typeof value !== 'object') {
    return false
  }
  const candidate = value as { version?: unknown; entries?: unknown }
  return (
    candidate.version === 1 &&
    Array.isArray(candidate.entries) &&
    candidate.entries.every((entry) => {
      if (!entry || typeof entry !== 'object') {
        return false
      }
      const item = entry as Partial<PersistedSessionParseCacheEntry>
      return (
        typeof item.path === 'string' &&
        typeof item.mtimeMs === 'number' &&
        (typeof item.sizeBytes === 'number' || item.sizeBytes === null) &&
        typeof item.platform === 'string' &&
        (item.session === null || typeof item.session === 'object')
      )
    })
  )
}
