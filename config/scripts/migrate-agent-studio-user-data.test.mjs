import { existsSync } from 'node:fs'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  defaultUserDataPaths,
  migrateAgentStudioUserData,
  readUserDataMigrationReceipt
} from './migrate-agent-studio-user-data.mjs'
import { migrateLegacyStudioProfile } from './migrate-userdata-orca-to-agent-studio.mjs'

// Filesystem-copy tests are portable; subprocess failure contracts have their own tests.
vi.mock('node:child_process', async (importOriginal) => ({
  ...(await importOriginal()),
  spawnSync: vi.fn(() => ({ status: 1, stdout: '', stderr: '' }))
}))

const roots = []

async function makeRoot() {
  const root = await mkdtemp(join(tmpdir(), 'agent-studio-user-data-migration-'))
  roots.push(root)
  return root
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

describe('Agent Studio user-data migration', () => {
  it('refuses takeover of an existing target without changing either profile', async () => {
    const root = await makeRoot()
    const source = join(root, 'orca')
    const target = join(root, 'agent-studio')
    await mkdir(source)
    await mkdir(target)
    await writeFile(join(source, 'orchestration.db'), 'old rows')
    await writeFile(join(target, 'orchestration.db'), 'different rows with the same rowids')
    expect(migrateLegacyStudioProfile({ source, target, apply: true })).toMatchObject({
      action: 'refused',
      reason: 'target_exists'
    })
    expect(await readFile(join(target, 'orchestration.db'), 'utf8')).toBe(
      'different rows with the same rowids'
    )
    expect(await readFile(join(source, 'orchestration.db'), 'utf8')).toBe('old rows')
  })

  it('refuses nested profiles before copying', async () => {
    const source = await makeRoot()
    expect(() =>
      migrateAgentStudioUserData({ source, target: join(source, 'nested'), apply: true })
    ).toThrow('must not contain one another')
  })
  it('resolves distinct current and legacy defaults on each platform', () => {
    expect(defaultUserDataPaths('darwin', {}, '/Users/test')).toEqual({
      source: '/Users/test/Library/Application Support/orca',
      target: '/Users/test/Library/Application Support/agent-studio'
    })
    expect(
      defaultUserDataPaths('win32', { APPDATA: 'C:\\Users\\test\\AppData' }, 'unused')
    ).toEqual({
      source: 'C:\\Users\\test\\AppData\\orca',
      target: 'C:\\Users\\test\\AppData\\agent-studio'
    })
    expect(defaultUserDataPaths('linux', { XDG_CONFIG_HOME: '/config' }, '/home/test')).toEqual({
      source: '/config/orca',
      target: '/config/agent-studio'
    })
  })

  it('defaults to a read-only readiness check', async () => {
    const root = await makeRoot()
    const source = join(root, 'Orca')
    const target = join(root, 'Agent Studio')
    await mkdir(source)

    expect(migrateAgentStudioUserData({ source, target })).toMatchObject({
      action: 'ready',
      sourceExists: true,
      targetExists: false
    })
    expect(existsSync(target)).toBe(false)
  })

  it('copies atomically, writes a receipt, and preserves the source', async () => {
    const root = await makeRoot()
    const source = join(root, 'Orca')
    const target = join(root, 'Agent Studio')
    await mkdir(join(source, 'nested'), { recursive: true })
    await writeFile(join(source, 'orca-data.json'), '{"ok":true}\n')
    await writeFile(join(source, 'nested', 'session.jsonl'), 'session\n')
    await writeFile(join(source, 'SingletonLock'), 'stale runtime lock\n')
    const now = new Date('2026-09-16T00:00:00.000Z')

    const result = migrateAgentStudioUserData({ source, target, apply: true, now: () => now })

    expect(result).toMatchObject({ action: 'copied', sourceExists: true, targetExists: true })
    expect(await readFile(join(source, 'orca-data.json'), 'utf8')).toBe('{"ok":true}\n')
    expect(await readFile(join(target, 'nested', 'session.jsonl'), 'utf8')).toBe('session\n')
    expect(existsSync(join(target, 'SingletonLock'))).toBe(false)
    expect(readUserDataMigrationReceipt(target)).toMatchObject({
      schemaVersion: 2,
      source,
      target,
      copiedAt: now.toISOString(),
      sourcePreserved: true,
      skippedRuntimeEntries: ['SingletonLock']
    })
  })

  it('refuses to merge into any existing target', async () => {
    const root = await makeRoot()
    const source = join(root, 'Orca')
    const target = join(root, 'Agent Studio')
    await mkdir(source)
    await mkdir(target)

    expect(migrateAgentStudioUserData({ source, target, apply: true })).toMatchObject({
      action: 'refused',
      reason: 'target_exists'
    })
  })
})
