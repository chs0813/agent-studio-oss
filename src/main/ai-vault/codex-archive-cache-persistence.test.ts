import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  ensureSessionParseCacheLoaded,
  flushSessionParseCachePersistForTests,
  initSessionParseCachePersistence,
  resetSessionParseCachePersistenceForTests,
  scheduleSessionParseCachePersist
} from './session-parse-cache-persistence'
import {
  createSessionParseStats,
  parseAgentSessionFileCached,
  resetSessionParseCacheForTests
} from './session-scanner-parse-cache'
import type { SessionFileCandidate } from './session-scanner-types'

const roots: string[] = []
afterEach(async () => {
  resetSessionParseCachePersistenceForTests()
  resetSessionParseCacheForTests()
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

describe('native Codex archive cache persistence', () => {
  it.each([false, true])(
    'preserves native archive state on restart (old schema %s)',
    async (oldSchema) => {
      const root = await mkdtemp(join(tmpdir(), 'studio-codex-archive-cache-'))
      roots.push(root)
      await mkdir(join(root, 'archived_sessions'))
      const path = join(
        root,
        'archived_sessions',
        'rollout-019f0000-1111-7222-8333-444444444444.jsonl'
      )
      await writeFile(
        path,
        `${JSON.stringify({
          type: 'session_meta',
          payload: { id: '019f0000-1111-7222-8333-444444444444', cwd: '/repo' }
        })}\n`
      )
      const fileStat = await stat(path)
      const candidate: SessionFileCandidate = {
        agent: 'codex',
        codexHome: root,
        file: {
          path,
          mtimeMs: fileStat.mtimeMs,
          modifiedAt: fileStat.mtime.toISOString(),
          sizeBytes: fileStat.size
        }
      }
      const filePath = join(root, 'parse-cache.json')
      initSessionParseCachePersistence({ filePath, appVersion: 'test-archive' })
      await ensureSessionParseCacheLoaded()
      const stats = createSessionParseStats()
      expect(await parseAgentSessionFileCached(candidate, 'linux', stats)).toMatchObject({
        providerArchived: true
      })
      scheduleSessionParseCachePersist(stats)
      await flushSessionParseCachePersistForTests()
      if (oldSchema) {
        // Older cache rows cannot be reused as an authoritative archive readback.
        const persisted = JSON.parse(await readFile(filePath, 'utf8'))
        persisted.schemaVersion = 2
        await writeFile(filePath, JSON.stringify(persisted))
      } else {
        // A restart hit must preserve archive state without rereading the rollout.
        await rm(path)
      }
      resetSessionParseCachePersistenceForTests()
      resetSessionParseCacheForTests()
      initSessionParseCachePersistence({ filePath, appVersion: 'test-archive' })
      await ensureSessionParseCacheLoaded()
      const restartedStats = createSessionParseStats()
      expect(await parseAgentSessionFileCached(candidate, 'linux', restartedStats)).toMatchObject({
        providerArchived: true,
        sessionId: '019f0000-1111-7222-8333-444444444444',
        codexHome: root
      })
      expect(restartedStats.reused).toBe(oldSchema ? 0 : 1)
      expect(restartedStats.fullParses).toBe(oldSchema ? 1 : 0)
    }
  )
})
