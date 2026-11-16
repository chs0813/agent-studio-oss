import { describe, expect, it } from 'vitest'
import type { UnifiedSessionEntry } from './types'
import {
  SESSION_SNAPSHOT_CACHE_KEY,
  readSessionSnapshots,
  writeSessionSnapshots,
  type SessionSnapshotStorage
} from './session-snapshot-cache'

function createMemoryStorage(): SessionSnapshotStorage {
  let value: string | null = null
  return {
    getItem: () => value,
    setItem: (_key, nextValue) => {
      value = nextValue
    }
  }
}

function entry(id: string): UnifiedSessionEntry {
  return {
    id,
    source: 'aiVault',
    system: 'hermes',
    sessionId: id,
    runId: null,
    title: `Hermes ${id}`,
    cwd: '/tmp',
    branch: null,
    model: null,
    createdAt: '2026-07-21T00:00:00.000Z',
    modifiedAt: '2026-07-21T00:00:00.000Z',
    messageCount: 1,
    totalTokens: 0,
    resumability: 'readonly',
    running: false,
    canResume: false,
    canFocus: false,
    focusSource: 'external_discovered',
    paneKey: null,
    tabId: null,
    pinned: false,
    sourcePath: '/tmp/session.json',
    transport: null,
    resume: null
  }
}

describe('session snapshot persistence', () => {
  it('retains the WorkBuddy directory across a cold app startup', () => {
    const storage = createMemoryStorage()
    const row = { ...entry('original-sid'), system: 'workbuddy', source: 'runtime' as const }
    writeSessionSnapshots(
      new Map([
        [
          'workbuddy',
          {
            entries: [row],
            lastRefreshed: new Date('2026-10-10T05:00:00.000Z')
          }
        ]
      ]),
      storage
    )
    expect(readSessionSnapshots(storage).get('workbuddy')?.entries).toEqual([row])
  })

  it('round-trips a snapshot through local storage for cold app startup', () => {
    const storage = createMemoryStorage()
    const refreshedAt = new Date('2026-07-21T10:00:00.000Z')
    writeSessionSnapshots(
      new Map([
        [
          'hermes',
          {
            entries: [entry('trader')],
            lastRefreshed: refreshedAt
          }
        ]
      ]),
      storage
    )

    const restored = readSessionSnapshots(storage).get('hermes')
    expect(restored?.entries[0]?.id).toBe('trader')
    expect(restored?.lastRefreshed.toISOString()).toBe(refreshedAt.toISOString())
  })

  it('ignores malformed cache data and lets live discovery take over', () => {
    const storage = createMemoryStorage()
    storage.setItem(SESSION_SNAPSHOT_CACHE_KEY, '{"version":1,"snapshots":null}')
    expect(readSessionSnapshots(storage)).toEqual(new Map())
  })
})
