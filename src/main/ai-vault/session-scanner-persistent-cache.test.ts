import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  configureSessionParseCachePersistence,
  loadSessionParseCacheSnapshot,
  resetSessionParsePersistenceForTests
} from './session-scanner-persistent-cache'

const roots: string[] = []

afterEach(async () => {
  resetSessionParsePersistenceForTests()
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

describe('session scanner persistent cache', () => {
  it('shares one snapshot load across concurrent scanners', async () => {
    const root = await mkdtemp(join(tmpdir(), 'orca-persistent-cache-'))
    roots.push(root)
    const cachePath = join(root, 'cache', 'session-parse-cache-v1.json')
    const entry = {
      path: '/tmp/claude.jsonl',
      mtimeMs: 1,
      sizeBytes: 2,
      platform: process.platform,
      session: null
    }
    await mkdir(dirname(cachePath), { recursive: true })
    await writeFile(cachePath, JSON.stringify({ version: 1, entries: [entry] }))
    configureSessionParseCachePersistence(cachePath)

    const [first, second] = await Promise.all([
      loadSessionParseCacheSnapshot(32),
      loadSessionParseCacheSnapshot(32)
    ])

    expect(first).toEqual([entry])
    expect(second).toEqual([entry])
  })
})
